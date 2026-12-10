import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The GUI launch must not wait for Packet Tracer to exit.
 *
 * ## What went wrong
 *
 * The launch was `execFile(executable, [], { detached: true, ... }, () => resolve())`,
 * and `execFile`'s callback fires **when the child terminates**. Packet Tracer is a
 * GUI that stays open, so the promise never settled: the readiness loop was never
 * entered, no `powershell.exe` was ever spawned, no artifact was ever written, and
 * the worker killed the adapter at its backstop. Three end-to-end attempts died
 * there; the third proved it with the adapter's last stderr line being
 * `[adapter] launching Packet Tracer` and then 600 s of silence.
 *
 * These tests pin the three properties that make that impossible: the launch
 * resolves on the `spawn` event rather than on exit, `unref()` releases the child
 * handle, and every way the launch can fail — synchronous throw, asynchronous
 * `error`, or an `error` after a successful spawn — is handled without an
 * unhandled 'error' event.
 *
 * Packet Tracer is never launched: `spawn` and `execFile` are both mocked.
 */

const cp = vi.hoisted(() => {
  const state = { driverCalls: [], readiness: [] };
  const execFile = vi.fn();

  // `adapter/index.js` builds its driver call as `promisify(execFile)`. Node's real
  // `execFile` carries a custom promisified form that resolves `{stdout, stderr}`;
  // a bare `vi.fn()` does not, so without this the driver would resolve a string
  // and the parsed automation result would silently become the PS_FAILED fallback.
  execFile[Symbol.for('nodejs.util.promisify.custom')] = (
    file,
    args,
    options,
  ) =>
    new Promise((resolve, reject) => {
      execFile(file, args, options, (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve({ stdout, stderr });
      });
    });

  return { execFile, spawn: vi.fn(), state };
});

vi.mock('node:child_process', () => ({
  execFile: cp.execFile,
  spawn: cp.spawn,
}));

import {
  buildArtifact,
  closePacketTracerByPid,
  closePreviousPacketTracer,
  ensurePacketTracerRunning,
  launchPacketTracer,
} from '../../../../adapter/index.js';
import {
  encodeResultFilename,
  RESULT_FLAGS,
} from '../domain/runtime-script.js';

const RUN_ID = '11111111-2222-4333-8444-555555555555';
const TEMPLATE_BYTES = Buffer.from('a small stand-in for a .pka');

/** A stand-in for a spawned GUI child. `spawnAdapter`-style: events, not streams. */
function fakeChild() {
  const child = new EventEmitter();
  child.unref = vi.fn();
  child.kill = vi.fn();
  return child;
}

/** A child that reports a successful OS-level spawn. */
const spawnableChild = () => {
  const child = fakeChild();
  queueMicrotask(() => child.emit('spawn'));
  return child;
};

/** The two JSON responses `buildArtifact` fetches before it launches anything. */
function stubApi() {
  const sha256 = createHash('sha256').update(TEMPLATE_BYTES).digest('hex');
  const responses = [
    {
      data: {
        template: { id: 'template-1', sha256 },
        // The real shape; `buildRuntimeScript` reads the arrays inside `topology`.
        spec: {
          topology: { devices: [], links: [], removeDevices: [] },
          instructions: { html: '' },
          timer: { countDownMs: 0 },
          schemaVersion: 2,
        },
      },
    },
    TEMPLATE_BYTES,
  ];

  vi.stubGlobal('fetch', async () => {
    const next = responses.shift();
    if (Buffer.isBuffer(next)) {
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => next,
      };
    }
    return { ok: true, status: 200, json: async () => next };
  });
}

const envBefore = { ...process.env };

/**
 * Removes the workspaces `buildArtifact` creates for this suite.
 *
 * The function cleans up after itself on every path it completes, but a test that
 * is aborted mid-flight — a timeout, or a deliberate mutation run — leaves its
 * `mkdtemp` directory behind. The prefix is this suite's own run id, so nothing a
 * real run produced can be matched.
 */
async function removeSuiteWorkspaces() {
  const temporary = os.tmpdir();
  const entries = await fs.readdir(temporary).catch(() => []);
  await Promise.all(
    entries
      .filter((name) => name.startsWith('topos-pt-11111111-'))
      .map((name) =>
        fs
          .rm(path.join(temporary, name), { recursive: true, force: true })
          .catch(() => {}),
      ),
  );
}

beforeEach(() => {
  cp.execFile.mockReset();
  cp.spawn.mockReset();
  cp.state.driverCalls.length = 0;
  cp.state.readiness.length = 0;

  // `execFile` serves two roles: the readiness probe (`-Command …`) and the driver
  // (`-File …`). They are told apart by argv, which is also what makes the ordering
  // between them assertable.
  cp.execFile.mockImplementation((_file, args, options, callback) => {
    const done = typeof options === 'function' ? options : callback;
    const argv = Array.isArray(args) ? args : [];

    if (argv.includes('-File')) {
      cp.state.driverCalls.push(argv);
      done(
        null,
        JSON.stringify({
          ok: true,
          code: null,
          message: 'The script module produced an artifact.',
          debug: 'stub',
        }),
        '',
      );
      return;
    }

    done(null, String(cp.state.readiness.shift() ?? '0'), '');
  });

  process.env.PACKET_TRACER_API_URL = 'http://127.0.0.1:5000';
  process.env.PACKET_TRACER_ADAPTER_TOKEN = 'test-token-not-a-real-credential';
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  process.env = { ...envBefore };
  await removeSuiteWorkspaces();
});

describe('launchPacketTracer — resolves without waiting for the GUI to exit', () => {
  it('does not resolve before the process is actually created', async () => {
    // `spawn()` returning an object is not evidence the OS created anything; the
    // `spawn` event is. Resolving early would report a launch that never happened.
    const child = fakeChild();
    let resolved = false;

    const pending = launchPacketTracer('PacketTracer.exe', () => child).then(
      () => {
        resolved = true;
      },
    );

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resolved).toBe(false);

    child.emit('spawn');
    await pending;
    expect(resolved).toBe(true);
  });

  it('resolves while the GUI process is still running', async () => {
    // The whole defect, in one assertion: nothing here emits `exit` or `close`,
    // which is exactly the state Packet Tracer stays in for the whole build.
    const child = fakeChild();
    const pending = launchPacketTracer('PacketTracer.exe', () => child);

    child.emit('spawn');
    const launched = await pending;

    expect(launched).toBe(child);
    expect(child.listenerCount('exit')).toBe(0);
    expect(child.listenerCount('close')).toBe(0);
  });

  it('unrefs the child so it cannot hold the adapter open', async () => {
    const child = fakeChild();
    const pending = launchPacketTracer('PacketTracer.exe', () => child);

    child.emit('spawn');
    await pending;

    expect(child.unref).toHaveBeenCalledTimes(1);
  });

  it('passes the executable through with no arguments, detached and ignored stdio', async () => {
    // Preserved from the previous implementation: an empty argv, a new process group,
    // and no streams to a child that outlives us.
    const spawnImpl = vi.fn(() => fakeChild());
    const pending = launchPacketTracer(
      'C:\\Program Files\\Cisco Packet Tracer 9.0.1\\bin\\PacketTracer.exe',
      spawnImpl,
    );
    spawnImpl.mock.results[0].value.emit('spawn');
    await pending;

    expect(spawnImpl).toHaveBeenCalledWith(
      'C:\\Program Files\\Cisco Packet Tracer 9.0.1\\bin\\PacketTracer.exe',
      [],
      { detached: true, stdio: 'ignore' },
    );
    // `detached` is load-bearing, and this assertion exists because it was removed
    // once and broke the exam: on this host an attached child dies with its parent
    // (`backend/.iso-test.mjs`), so the generated exam closed the moment the adapter
    // exited. The cost — a detached window is outside the supervisor's job, so a
    // killed adapter leaves it open until the next Test or a shutdown — is recorded
    // in `launchPacketTracer`'s docblock.
    expect(spawnImpl.mock.calls[0][2]).toHaveProperty('detached', true);
  });

  it('rejects when the process cannot be created', async () => {
    const child = fakeChild();
    const pending = launchPacketTracer('PacketTracer.exe', () => child);

    const error = Object.assign(new Error('spawn PacketTracer.exe ENOENT'), {
      code: 'ENOENT',
    });
    child.emit('error', error);

    await expect(pending).rejects.toThrow(/could not be started \(ENOENT\)/);
  });

  it('rejects when spawn itself throws', async () => {
    const spawnImpl = vi.fn(() => {
      throw Object.assign(new Error('bad executable'), { code: 'EINVAL' });
    });

    await expect(
      launchPacketTracer('PacketTracer.exe', spawnImpl),
    ).rejects.toThrow(/could not be started \(EINVAL\)/);
  });

  it('does not treat an error after a successful spawn as a launch failure', async () => {
    // Packet Tracer dying on its own is a readiness problem, not a launch problem.
    // Throwing here would land in a promise nobody awaits.
    const child = fakeChild();
    const pending = launchPacketTracer('PacketTracer.exe', () => child);
    child.emit('spawn');

    const launched = await pending;

    expect(() =>
      child.emit(
        'error',
        Object.assign(new Error('crashed'), { code: 'ECONNRESET' }),
      ),
    ).not.toThrow();
    expect(launched).toBe(child);
  });
});

describe('ensurePacketTracerRunning — reuse, launch, then readiness', () => {
  it('reports ready without launching when a window is already up', async () => {
    cp.state.readiness.push('1');

    await expect(ensurePacketTracerRunning()).resolves.toBe(true);
    expect(cp.spawn).not.toHaveBeenCalled();
    expect(cp.state.driverCalls).toHaveLength(0);
  });

  it('launches, then reports ready once the poll sees a window', async () => {
    cp.state.readiness.push('0', '1');
    cp.spawn.mockImplementation(() => spawnableChild());

    await expect(ensurePacketTracerRunning()).resolves.toBe(true);
    expect(cp.spawn).toHaveBeenCalledTimes(1);

    // The probe ran twice: once to detect, once inside the readiness loop. That
    // second probe is the proof the loop was reached at all — under the old
    // implementation it never ran, which is why no PowerShell process existed.
    const probes = cp.execFile.mock.calls.filter(
      ([, argv]) => Array.isArray(argv) && argv.includes('-Command'),
    );
    expect(probes).toHaveLength(2);
  });

  it('returns false when the launch fails, without waiting out the budget', async () => {
    cp.state.readiness.push('0');
    const child = fakeChild();
    cp.spawn.mockImplementation(() => child);

    const pending = ensurePacketTracerRunning();
    // Wait for the launch to have happened before emitting: `EventEmitter` throws
    // when `error` is emitted with no listener, and `ensurePacketTracerRunning`
    // reaches the launch only after the detection probe has resolved.
    await vi.waitFor(() => expect(cp.spawn).toHaveBeenCalled());
    child.emit('error', Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));

    await expect(pending).resolves.toBe(false);
    // One probe only: the detect. Nothing was created, so there was nothing to poll
    // for, and the automation reports PT_NOT_RUNNING as it always did.
    const probes = cp.execFile.mock.calls.filter(
      ([, argv]) => Array.isArray(argv) && argv.includes('-Command'),
    );
    expect(probes).toHaveLength(1);
  });

  it('gives up after the launch budget when the window never appears', async () => {
    vi.useFakeTimers();
    try {
      cp.state.readiness.push('0');
      // Always "not up", however many times it is asked.
      cp.execFile.mockImplementation((_file, args, options, callback) => {
        const done = typeof options === 'function' ? options : callback;
        const argv = Array.isArray(args) ? args : [];
        if (argv.includes('-File')) {
          cp.state.driverCalls.push(argv);
          done(null, '{}', '');
          return;
        }
        done(null, '0', '');
      });
      cp.spawn.mockImplementation(() => spawnableChild());

      const pending = ensurePacketTracerRunning();
      // One tick past the verified 120 s budget.
      await vi.advanceTimersByTimeAsync(120_000 + 1);

      await expect(pending).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('buildArtifact — the driver is reached after the launch stage', () => {
  it('runs after launch and polling, and records that Packet Tracer was launched', async () => {
    stubApi();
    cp.state.readiness.push('0', '1');
    cp.spawn.mockImplementation(() => spawnableChild());

    const { report } = await buildArtifact(RUN_ID);

    expect(report.packetTracerLaunched).toBe(true);

    const driver = cp.state.driverCalls[0];
    expect(driver).toBeTruthy();
    expect(driver).toContain('-File');
    expect(driver.join(' ')).toContain('pt-automation.ps1');
    expect(driver).toContain('-TimeoutSeconds');
    // The 240 s artifact wait is passed through unchanged.
    expect(driver).toContain('240');
  });

  it('still reaches the driver when Packet Tracer is already up', async () => {
    stubApi();
    cp.state.readiness.push('1');

    const { report } = await buildArtifact(RUN_ID);

    expect(report.packetTracerLaunched).toBe(true);
    expect(cp.spawn).not.toHaveBeenCalled();
    expect(cp.state.driverCalls).toHaveLength(1);
  });

  it('carries the driver UIA diagnostics into the report, on the success path', async () => {
    // The wiring, not just the helper: the driver emits these, and before this
    // they stopped at the adapter and never reached the database — so a run that
    // failed in the navigation could not say where.
    //
    // The driver mock writes a real artifact, because the *success* path is a
    // different branch of `buildArtifact` from the no-artifact path and each one
    // attaches the diagnostics separately. A stub that produced nothing would
    // leave this assertion passing while the branch that matters was never run.
    stubApi();
    cp.state.readiness.push('1');
    cp.execFile.mockImplementation((_file, args, options, callback) => {
      const done = typeof options === 'function' ? options : callback;
      const argv = Array.isArray(args) ? args : [];
      if (argv.includes('-File')) {
        cp.state.driverCalls.push(argv);
        const outputDir = argv[argv.indexOf('-OutputDirectory') + 1];
        writeFileSync(
          path.join(
            outputDir,
            encodeResultFilename({
              assessmentItemCount: 8,
              assessmentScoreCount: 8,
              leafCount: 473,
              treeChildCount: 8,
              percentageComplete: 12.5,
              isActivityFile: true,
              flags:
                RESULT_FLAGS.instructionsApplied |
                RESULT_FLAGS.timerApplied |
                RESULT_FLAGS.reopenSucceeded |
                RESULT_FLAGS.answerNetworkPresent |
                RESULT_FLAGS.initialNetworkPresent,
              countDownMs: 0,
              devicesAdded: 0,
              linksAdded: 0,
            }),
          ),
          Buffer.from('a stand-in for a .pka'),
        );
        done(
          null,
          JSON.stringify({
            ok: true,
            code: null,
            message: 'The script module produced an artifact.',
            debug: 'TOPOS done flags=63',
            lastStep: 'configure-dialog:apps-list',
            uiaNotes: [
              'apps-list:module-entry :: COMException: HRESULT E_FAIL',
            ],
          }),
          '',
        );
        return;
      }
      done(null, String(cp.state.readiness.shift() ?? '0'), '');
    });

    const { report, artifactBase64 } = await buildArtifact(RUN_ID);

    // The success path was actually taken.
    expect(report.artifact.produced).toBe(true);
    expect(artifactBase64).toBeTruthy();
    expect(report.activity.reopenSucceeded).toBe(true);

    expect(report.diagnostics.lastStep).toBe('configure-dialog:apps-list');
    expect(report.diagnostics.uiaNotes).toEqual([
      'apps-list:module-entry :: COMException: HRESULT E_FAIL',
    ]);
    // The existing diagnostic is untouched by the addition.
    expect(report.diagnostics.debug).toContain('flags=63');
  });

  it('stays compatible with a driver that emits no UIA diagnostics', async () => {
    stubApi();
    cp.state.readiness.push('1');

    const { report } = await buildArtifact(RUN_ID);

    expect(report.diagnostics.lastStep).toBeNull();
    expect(report.diagnostics.uiaNotes).toEqual([]);
  });
});

/**
 * The Packet Tracer lifecycle across runs.
 *
 * Nothing used to close Packet Tracer at all: the launch was `detached` on the
 * reasoning that a desktop application may be left open across runs, so every Test
 * left a window behind. A measured session held two of them (~965 MB) with no adapter
 * and no supervisor alive.
 *
 * The owner then chose the lifecycle these tests pin, after rejecting the simpler one:
 *
 *   - The window **stays open after a Test**, because it is the generated exam and the
 *     teacher must be able to open and try it. Closing it at the end of the run was
 *     tried and was wrong — it shut the exam the moment the topology appeared.
 *   - The **next** Test closes the previous one, so windows do not stack.
 *   - Shutdown closes whatever is left.
 *
 * Because the process that opens a window and the process that closes it are
 * different adapter runs, the pid travels through a file in the temp directory. That
 * file is why every close is gated on the image name: a pid read from disk can be
 * recycled, and killing the wrong program is worse than leaving a window open.
 */
describe('Packet Tracer lifecycle — recorded, replaced by the next run, never guessed', () => {
  /**
   * Launches through the real `launchPacketTracer`, so the pid record is written
   * exactly the way production writes it.
   */
  async function launchWithPid(pid) {
    const child = fakeChild();
    child.pid = pid;
    const spawnImpl = vi.fn(() => child);
    const pending = launchPacketTracer('PacketTracer.exe', spawnImpl);
    child.emit('spawn');
    await pending;
    return child;
  }

  it('records the pid of the window it launches', async () => {
    // 999_999 does not exist, so the only way `closePreviousPacketTracer` can answer
    // `not-running` rather than `not-recorded` is if the launch recorded it.
    await launchWithPid(999_999);

    const result = await closePreviousPacketTracer({ budgetMs: 1000 });

    expect(result.reason).toBe('not-running');
    expect(result.pid).toBe(999_999);
  });

  it('is a no-op when no run has recorded a window', async () => {
    // Consume any record left by the test above, then ask again.
    await closePreviousPacketTracer({ budgetMs: 1000 });

    const result = await closePreviousPacketTracer({ budgetMs: 1000 });

    expect(result).toEqual({ closed: false, reason: 'not-recorded' });
  });

  it('clears the record after acting on it, so it is used once', async () => {
    await launchWithPid(999_998);

    const first = await closePreviousPacketTracer({ budgetMs: 1000 });
    const second = await closePreviousPacketTracer({ budgetMs: 1000 });

    expect(first.pid).toBe(999_998);
    expect(second.reason).toBe('not-recorded');
  });

  it('reports not-running for a pid that has already exited', async () => {
    const result = await closePacketTracerByPid(999_997, { budgetMs: 500 });

    expect(result.closed).toBe(false);
    expect(result.reason).toBe('not-running');
  });

  it('refuses to kill a live pid that is not Packet Tracer', async () => {
    // The safety property that matters: a recycled pid must never be killed. This
    // process is alive and named `node`, so the image check must refuse.
    const result = await closePacketTracerByPid(process.pid, { budgetMs: 500 });

    expect(result.closed).toBe(false);
    expect(result.reason).toBe('not-packet-tracer');
    // Still running, which is the point.
    expect(() => process.kill(process.pid, 0)).not.toThrow();
  });

  it('ignores a corrupt record instead of passing it to process.kill', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const file = path.join(os.tmpdir(), 'topos-packet-tracer.pid');

    for (const garbage of ['not-a-pid', '-1', '0', '', '1e9', '12 34']) {
      fs.writeFileSync(file, garbage, 'utf8');

      const result = await closePreviousPacketTracer({ budgetMs: 200 });

      expect(result.reason, `record ${JSON.stringify(garbage)}`).toBe(
        'not-recorded',
      );
      // And the unusable record is cleared, so it is not retried forever.
      expect(fs.existsSync(file)).toBe(false);
    }
  });
});
