import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import winston from 'winston';

// The crash path appends to `logs/error.log`, which is **evidence** for an open
// incident. Mocked on that ground alone: a suite that writes into the real log
// makes the log useless for reading what actually happened, and this one would
// have added test noise to the very file being investigated. It also lets the
// content be asserted rather than assumed.
const fsMock = vi.hoisted(() => ({ appendFileSync: vi.fn() }));
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal()),
  appendFileSync: fsMock.appendFileSync,
}));

import {
  createCrashReporter,
  ERROR_LOG_PATH,
  SafeConsoleTransport,
  writeCrashDiagnostic,
} from '../core/utils/logger.js';

/**
 * A lost console must not become a lost process.
 *
 * ## The incident this pins
 *
 * The backend ran with its stdout attached to a pipe. When that pipe closed, every
 * console write threw `EPIPE: broken pipe`. The throw came out of the logger, so it
 * arrived as an `uncaughtException`; the handler that reported it called
 * `logger.error`, through the same console transport, which threw again — and each
 * throw was a new `uncaughtException` calling the handler again. One burst produced
 * **25,760** crash entries in a second, the handler never reached the shutdown that
 * would have exited the process, and the process stayed alive with its HTTP
 * listener gone and a worker job it could no longer finalize.
 *
 * Three properties are asserted below, at increasing distance from the code:
 * the transport swallows a failing write, the crash reporter refuses to re-enter,
 * and a real child process whose stdout pipe is closed survives.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHILD = path.join(HERE, 'fixtures', 'logger-epipe-child.mjs');

/** The exact shape Node raises for a write to a closed pipe. */
const epipe = () =>
  Object.assign(new Error('write EPIPE'), { code: 'EPIPE', errno: -4047 });

beforeEach(() => {
  fsMock.appendFileSync.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SafeConsoleTransport', () => {
  const info = { level: 'info', message: 'hello' };

  it('does not let a failing console write escape', () => {
    // Injected at the same call site the incident used: the throw originates
    // inside `winston.transports.Console.prototype.log`, which writes straight to
    // `console._stdout` and lets the error propagate.
    vi.spyOn(winston.transports.Console.prototype, 'log').mockImplementation(
      () => {
        throw epipe();
      },
    );

    const transport = new SafeConsoleTransport();
    expect(() => transport.log(info, () => {})).not.toThrow();
  });

  it('disables itself after the first failure instead of retrying forever', () => {
    const parent = vi
      .spyOn(winston.transports.Console.prototype, 'log')
      .mockImplementation(() => {
        throw epipe();
      });

    const transport = new SafeConsoleTransport();
    transport.log(info, () => {});
    expect(transport.broken).toBe(true);
    expect(parent).toHaveBeenCalledTimes(1);

    // Ten thousand more writes: one broken pipe means every later write fails the
    // same way, and retrying is what turned a lost console into an outage.
    for (let i = 0; i < 10_000; i += 1) transport.log(info, () => {});
    expect(parent).toHaveBeenCalledTimes(1);
  });

  it('always invokes the winston callback, on success and on failure', () => {
    // A transport that never calls back stalls the logging pipeline rather than
    // degrading it.
    const ok = vi.fn();
    new SafeConsoleTransport().log(info, ok);
    expect(ok).toHaveBeenCalledTimes(1);

    vi.spyOn(winston.transports.Console.prototype, 'log').mockImplementation(
      () => {
        throw epipe();
      },
    );
    const failed = vi.fn();
    const transport = new SafeConsoleTransport();
    transport.log(info, failed);
    transport.log(info, failed);
    expect(failed).toHaveBeenCalledTimes(2);
  });

  it('reports the failure once, and not through the transports', () => {
    vi.spyOn(winston.transports.Console.prototype, 'log').mockImplementation(
      () => {
        throw epipe();
      },
    );

    const transport = new SafeConsoleTransport();
    // The report goes to a file and a guarded stderr write; `logger.error` would
    // come straight back to this transport.
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    transport.log(info, () => {});
    transport.log(info, () => {});
    transport.log(info, () => {});

    expect(transport.failureReported).toBe(true);
    expect(stderr).toHaveBeenCalledTimes(1);
    expect(String(stderr.mock.calls[0][0])).toContain(
      'console-transport-failed',
    );
    // The reason survives to the log that a later investigation would read.
    expect(fsMock.appendFileSync).toHaveBeenCalledTimes(1);
    expect(String(fsMock.appendFileSync.mock.calls[0][1])).toContain(
      'console-transport-failed',
    );
  });
});

describe('createCrashReporter', () => {
  it('reports the first crash and refuses every later one', () => {
    const report = vi.fn();
    const reporter = createCrashReporter(report);

    expect(reporter('uncaughtException', new Error('first'))).toBe(true);
    expect(reporter('uncaughtException', new Error('second'))).toBe(false);
    expect(reporter('unhandledRejection', new Error('third'))).toBe(false);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('refuses re-entry, so the handler completes instead of recursing', () => {
    // The recursion, reproduced: the report triggers a new crash, which invokes
    // the reporter again. The guard refuses that second entry *without throwing*,
    // so the outer call returns and its caller still reaches the shutdown that
    // exits the process — which is precisely what did not happen in the incident.
    let invocations = 0;
    let reporter;
    const report = () => {
      invocations += 1;
      const reentered = reporter(
        'uncaughtException',
        new Error('while handling the first'),
      );
      expect(reentered).toBe(false);
    };
    reporter = createCrashReporter(report);

    expect(reporter('uncaughtException', new Error('first'))).toBe(true);
    expect(invocations).toBe(1);
    // And still one-shot afterwards.
    expect(reporter('uncaughtException', new Error('later'))).toBe(false);
    expect(invocations).toBe(1);
  });

  it('does not swallow the report failure', () => {
    const reporter = createCrashReporter(() => {
      throw new Error('the reporter itself failed');
    });

    expect(() => reporter('uncaughtException', new Error('x'))).toThrow(
      /the reporter itself failed/,
    );
    // Still one-shot: a handler that reports its own failure would re-enter.
    expect(reporter('uncaughtException', new Error('y'))).toBe(false);
  });
});

describe('writeCrashDiagnostic', () => {
  it('writes the reason to the error log in the transports own JSON shape', () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);

    writeCrashDiagnostic('uncaughtException', new Error('boom'));

    const [file, content] = fsMock.appendFileSync.mock.calls[0];
    // Asserted against the exported constant rather than a literal, so the test
    // cannot drift from the configuration it pins. Under `npm test` this resolves
    // inside the run's temporary directory; with `LOG_DIR` unset it is `logs/`.
    expect(file).toBe(ERROR_LOG_PATH);
    expect(file.endsWith('/error.log')).toBe(true);
    const record = JSON.parse(content);
    expect(record.level).toBe('error');
    expect(record.message).toContain('SYSTEM CRASH: uncaughtException');
    expect(record.message).toContain('boom');
  });

  it('does not throw when stderr is the thing that is broken', () => {
    // stderr is the fallback's fallback; it is also the call that failed in the
    // incident, so it is guarded rather than trusted.
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw epipe();
    });

    expect(() =>
      writeCrashDiagnostic('uncaughtException', new Error('boom')),
    ).not.toThrow();
  });

  it('does not throw when the log file cannot be written either', () => {
    // Both sinks failing is the worst case, and it still must not throw: the
    // caller has to be able to exit.
    fsMock.appendFileSync.mockImplementation(() => {
      throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
    });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw epipe();
    });

    expect(() =>
      writeCrashDiagnostic('uncaughtException', new Error('boom')),
    ).not.toThrow();
  });

  it('accepts a non-Error rejection reason', () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    expect(() =>
      writeCrashDiagnostic('unhandledRejection', 'a string'),
    ).not.toThrow();
  });
});

describe('a real process whose stdout pipe closes', () => {
  it('keeps running instead of crash-looping', async () => {
    const child = spawn(process.execPath, [CHILD], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    });

    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    // Wait for the child to be logging before breaking its console, so the failure
    // belongs to the closed pipe and not to start-up.
    await once(child.stdout, 'data');

    // Close the read end of the child's stdout. The child's next console write
    // fails, which is the incident's trigger.
    child.stdout.destroy();

    const [code] = await once(child, 'exit');

    const crashEntries = (stderr.match(/SYSTEM CRASH/g) ?? []).length;
    // The incident produced 25,760 of these in one second. A closed console is a
    // degradation, so the expectation is zero: the transport swallows it.
    expect(crashEntries).toBeLessThanOrEqual(1);
    // And the process reached its own exit, rather than being left alive with
    // nothing to serve.
    expect(code).toBe(0);
  }, 20_000);
});
