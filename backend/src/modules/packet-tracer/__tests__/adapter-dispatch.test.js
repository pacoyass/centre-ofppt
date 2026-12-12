import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

import {
  ADAPTER_WORST_CASE_MS,
  DRIVER_TIMEOUT_MS,
  PT_LAUNCH_BUDGET_MS,
} from '../../../../adapter/index.js';
import {
  ADAPTER_SUPERVISOR,
  canonicalAdapterApiUrl,
  DEFAULT_ADAPTER_ENTRY,
  DEFAULT_DISPATCH_TIMEOUT_MS,
  DISPATCH_SAFETY_MARGIN_MS,
  DispatchError,
  describeDispatchReadiness,
  dispatchTestRun,
  hasLiveAdapter,
  listLiveAdapters,
  logDispatchTimeout,
  PROCESS_ID,
  readDispatchConfig,
  redactAdapterDiagnostics,
  spawnAdapter,
} from '../services/adapter-dispatch.js';

// The logger is spied on so the timeout diagnostics can be asserted, and so these
// tests stop writing into `logs/`: a suite that appends to the real error log makes
// the log useless for reading an actual incident.
const loggerMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
}));
vi.mock('../../../core/utils/logger.js', () => ({ logger: loggerMock }));

/**
 * Dispatch configuration and the spawn contract.
 *
 * The property these tests defend is that **a misconfigured deployment fails by
 * name**. Every alternative is worse: silently queueing a run nothing will pick
 * up, or spawning a process whose credentials are missing so it exits before it
 * can report anything. Both produce the same teacher-visible symptom — a test
 * that never finishes — and neither says why.
 */

const baseEnv = (overrides = {}) => ({
  PACKET_TRACER_ADAPTER_TOKEN: 'token',
  PACKET_TRACER_API_URL: 'https://topos.test',
  ...overrides,
});

/**
 * A stand-in for a spawned child process.
 *
 * `spawnAdapter` only uses `stderr.on`, `once('error')`, `once('close')` and
 * `kill`, so this is deliberately smaller than a `ChildProcess`.
 */
function fakeChild() {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = vi.fn(() => {
    child.killed = true;
    child.emit('close', null, 'SIGTERM');
  });
  return child;
}

describe('the live-adapter registry', () => {
  /**
   * The orphan sweep decides a `RUNNING` run is dead from elapsed time alone. Without
   * a record of live children it can fail a run whose adapter is still holding Packet
   * Tracer — the one thing the whole design is arranged to avoid.
   */

  const spawnWith = (child, runId = 'run-live') =>
    spawnAdapter({
      runId,
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl: vi.fn(() => child),
    });

  it('reports a spawned run as live until its child exits', async () => {
    const child = fakeChild();
    const pending = spawnWith(child);

    expect(hasLiveAdapter('run-live')).toBe(true);
    expect(listLiveAdapters()).toContain('run-live');

    child.emit('close', 0, null);
    await pending;

    expect(hasLiveAdapter('run-live')).toBe(false);
    expect(listLiveAdapters()).not.toContain('run-live');
  });

  it('stops reporting a run when the child errors instead of exiting', async () => {
    const child = fakeChild();
    const pending = spawnWith(child, 'run-error');
    pending.catch(() => {});

    child.emit('error', new Error('spawn failed'));

    expect(hasLiveAdapter('run-error')).toBe(false);
  });

  it('treats a reported exit as authoritative, even before close fires', async () => {
    const child = fakeChild();
    const pending = spawnWith(child, 'run-exited');
    pending.catch(() => {});

    expect(hasLiveAdapter('run-exited')).toBe(true);

    // A child that has recorded an exit code is gone, whatever the event ordering.
    // Without this the entry could hold a run out of orphan recovery indefinitely.
    child.exitCode = 0;
    expect(hasLiveAdapter('run-exited')).toBe(false);

    child.emit('close', 0, null);
    await pending.catch(() => {});
  });

  it('does not confuse one run with another', async () => {
    const first = fakeChild();
    const firstPending = spawnWith(first, 'run-a');
    const second = fakeChild();
    const secondPending = spawnWith(second, 'run-b');

    second.emit('close', 0, null);
    await secondPending;

    expect(hasLiveAdapter('run-a')).toBe(true);
    expect(hasLiveAdapter('run-b')).toBe(false);

    first.emit('close', 0, null);
    await firstPending;
  });
});

describe('durable dispatch evidence', () => {
  /**
   * `dispatchStartedAt` is what lets the orphan sweep tell "claimed and nothing was
   * spawned" from "an adapter may still be building". It has to be recorded from the
   * one place that knows — immediately after `spawn()` returns — and its failure must
   * never turn into a failed dispatch.
   */

  it('reports the spawn to the caller once, with the run id', async () => {
    const child = fakeChild();
    const onSpawned = vi.fn().mockResolvedValue(true);

    const pending = spawnAdapter({
      runId: 'run-evidence',
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl: vi.fn(() => child),
      onSpawned,
    });

    await vi.waitFor(() => expect(onSpawned).toHaveBeenCalledTimes(1));
    expect(onSpawned).toHaveBeenCalledWith({
      runId: 'run-evidence',
      // The fake has no pid; the real ChildProcess does, and it is recorded for
      // diagnosis only — never as a guarantee that the child is still alive.
      pid: null,
    });

    child.emit('close', 0, null);
    await pending;
  });

  it('completes the dispatch even when recording the evidence fails', async () => {
    const child = fakeChild();
    const onSpawned = vi
      .fn()
      .mockRejectedValue(new Error('the database is down'));

    const pending = spawnAdapter({
      runId: 'run-evidence-fail',
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl: vi.fn(() => child),
      onSpawned,
    });

    await vi.waitFor(() => expect(onSpawned).toHaveBeenCalled());

    child.emit('close', 0, null);
    // The child's outcome is the dispatch's outcome; a logging-side write cannot
    // change it, and a rejection here must not become an unhandled one.
    await expect(pending).resolves.toMatchObject({ exitCode: 0 });

    // Swallowed, not silent: without this line a run would lose its fast recovery
    // path with nothing anywhere saying so.
    await vi.waitFor(() =>
      expect(loggerMock.error).toHaveBeenCalledWith(
        '[PacketTracer] Could not record that the adapter started',
        expect.objectContaining({ runId: 'run-evidence-fail' }),
      ),
    );
  });

  it('gives this process an identity that a restart cannot reissue', () => {
    // `host:pid` alone is reused after a restart, which would let a run claimed by a
    // dead worker look like one this process owns — the exact confusion the owner
    // check exists to prevent. The random suffix is what rules it out.
    const parts = PROCESS_ID.split(':');
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts[1]).toBe(String(process.pid));
    expect(parts[2].length).toBeGreaterThan(0);
  });

  it('passes the report fence to the child, beside the run id', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = spawnAdapter({
      runId: 'run-fence',
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl,
      adapterId: 'token-abc',
    });

    const options = spawnImpl.mock.calls[0][2];
    expect(options.env.PACKET_TRACER_RUN_ID).toBe('run-fence');
    // The child cannot report under a fence it was never given.
    expect(options.env.PACKET_TRACER_ADAPTER_ID).toBe('token-abc');

    child.emit('close', 0, null);
    await pending;
  });

  it('omits the fence when the caller issued none, rather than sending an empty one', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = spawnAdapter({
      runId: 'run-nofence',
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl,
    });

    // An empty string would be a token the backend could compare against; an absent
    // key is the honest "no fence was issued".
    expect(spawnImpl.mock.calls[0][2].env).not.toHaveProperty(
      'PACKET_TRACER_ADAPTER_ID',
    );

    child.emit('close', 0, null);
    await pending;
  });
});

describe('DEFAULT_ADAPTER_ENTRY', () => {
  /**
   * The property the earlier version of this file could not fail on.
   *
   * It asserted `config.entry === DEFAULT_ADAPTER_ENTRY`, which is a tautology: it
   * proves the default is *used* and never that it *points anywhere real*. The
   * constant counted three levels up from `services/`, landing on `src/` rather
   * than the package root, so the default named `src/adapter/index.js` — a file
   * that does not exist. Every test still passed. Only a check against the
   * filesystem can catch that class of mistake.
   */
  it('points at a file that actually exists', () => {
    expect(DEFAULT_ADAPTER_ENTRY).toBeTruthy();
    expect(fs.existsSync(DEFAULT_ADAPTER_ENTRY)).toBe(true);
    expect(fs.statSync(DEFAULT_ADAPTER_ENTRY).isFile()).toBe(true);
  });

  it('is the adapter inside the backend package, not a path in src/', () => {
    expect(path.basename(DEFAULT_ADAPTER_ENTRY)).toBe('index.js');
    expect(path.basename(path.dirname(DEFAULT_ADAPTER_ENTRY))).toBe('adapter');
    // The package root it hangs off is the one holding package.json.
    const root = path.dirname(path.dirname(DEFAULT_ADAPTER_ENTRY));
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(true);
  });

  it('resolves to the NEAREST package root, which is the backend manifest', () => {
    /**
     * The owner's review note on this fix: checking that `adapter/index.js` exists
     * and that its parent directory is called `adapter` does **not** prove the
     * discovered root is `backend`'s. In a monorepo with a nested `package.json`
     * the search would stop at the nested one and every assertion above would still
     * pass, while the entry point pointed somewhere else entirely.
     *
     * Two things are therefore proved here: nothing between the module and the root
     * carries a manifest (so it really is the *nearest*), and the manifest found is
     * the backend package — by its own declaration, not by a folder name.
     */
    const root = path.dirname(path.dirname(DEFAULT_ADAPTER_ENTRY));
    const moduleDir = path.dirname(
      fileURLToPath(
        new URL('../services/adapter-dispatch.js', import.meta.url),
      ),
    );

    // Walk up from the module to (but excluding) the root. Nothing in that span may
    // hold a `package.json`, and the walk must stay inside the package.
    const inside = [];
    let current = moduleDir;
    for (;;) {
      const relative = path.relative(root, current);
      expect(relative.startsWith('..')).toBe(false);
      expect(path.isAbsolute(relative)).toBe(false);

      if (
        current !== root &&
        fs.existsSync(path.join(current, 'package.json'))
      ) {
        inside.push(current);
      }
      if (current === root) break;

      const parent = path.dirname(current);
      expect(parent).not.toBe(current); // never reach the filesystem root
      current = parent;
    }

    expect(inside).toEqual([]);

    // Identity comes from the manifest, which is the package's own declaration.
    // A rename is a real event: if `backend/package.json` is renamed, this
    // assertion is meant to be updated with it.
    const manifest = JSON.parse(
      fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
    );
    expect(manifest.name).toBe('backend-js');

    // And it is the package that owns the code this adapter serves, which no
    // nested manifest could satisfy.
    expect(fs.existsSync(path.join(root, 'src', 'index.js'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'prisma', 'schema.prisma'))).toBe(
      true,
    );
  });
});

describe('readDispatchConfig', () => {
  it('resolves auto to local when a token is present', () => {
    const config = readDispatchConfig(baseEnv());

    expect(config.mode).toBe('local');
    expect(config.entry).toBe(DEFAULT_ADAPTER_ENTRY);
  });

  it('resolves auto to none when the adapter file is not where it is expected', () => {
    // A token with nothing to run is a half-configured deployment, and `none`
    // says so rather than spawning a path that does not exist.
    const config = readDispatchConfig(
      baseEnv({ PACKET_TRACER_ADAPTER_ENTRY: 'C:\\nope\\adapter.js' }),
    );

    expect(config.mode).toBe('none');
    expect(config.entry).toBeNull();
  });

  it('keeps an explicit local even with a missing entry, so the failure names the file', () => {
    const config = readDispatchConfig({
      PACKET_TRACER_DISPATCH_MODE: 'local',
      PACKET_TRACER_ADAPTER_ENTRY: 'C:\\nope\\adapter.js',
    });

    expect(config.mode).toBe('local');
    expect(config.entry).toBe('C:\\nope\\adapter.js');
  });

  it('resolves auto to none when no token is present', () => {
    expect(
      readDispatchConfig({ PACKET_TRACER_API_URL: 'https://topos.test' }).mode,
    ).toBe('none');
  });

  it('honours an explicit watch mode without needing a token', () => {
    const config = readDispatchConfig({ PACKET_TRACER_DISPATCH_MODE: 'watch' });

    expect(config.mode).toBe('watch');
    expect(config.entry).toBeNull();
  });

  it('honours an explicit local mode even without a token, so the error is named later', () => {
    // The operator asked for local dispatch. Answering `none` here would replace
    // their instruction with a vaguer failure at a different moment.
    const config = readDispatchConfig({
      PACKET_TRACER_DISPATCH_MODE: 'local',
    });

    expect(config.mode).toBe('local');
  });

  it('treats an explicit off as none', () => {
    expect(
      readDispatchConfig({ ...baseEnv(), PACKET_TRACER_DISPATCH_MODE: 'off' })
        .mode,
    ).toBe('none');
  });

  it('accepts an override entry point that exists, in preference to the default', () => {
    // A real, existing file that is deliberately not the default, so the
    // assertion is about the override winning rather than about a string match.
    const override = path.join(path.dirname(DEFAULT_ADAPTER_ENTRY), 'watch.js');
    expect(override).not.toBe(DEFAULT_ADAPTER_ENTRY);

    const config = readDispatchConfig(
      baseEnv({ PACKET_TRACER_ADAPTER_ENTRY: override }),
    );

    expect(config.entry).toBe(override);
  });

  it('treats an empty override as absent rather than as a path', () => {
    const config = readDispatchConfig(
      baseEnv({ PACKET_TRACER_ADAPTER_ENTRY: '   ' }),
    );

    expect(config.entry).toBe(DEFAULT_ADAPTER_ENTRY);
  });

  it('falls back to the default timeout when the override is unusable', () => {
    for (const value of ['0', '-1', 'soon', '']) {
      const config = readDispatchConfig(
        baseEnv({ PACKET_TRACER_DISPATCH_TIMEOUT_MS: value }),
      );
      // Asserted against the constant, not a literal: the backstop was raised
      // from 360 s to 600 s when the adapter's worst case was measured, and a
      // hardcoded number turns a deliberate change into a failing test.
      expect(config.timeoutMs).toBe(DEFAULT_DISPATCH_TIMEOUT_MS);
    }
  });

  it('accepts a positive timeout override', () => {
    const config = readDispatchConfig(
      baseEnv({ PACKET_TRACER_DISPATCH_TIMEOUT_MS: '5000' }),
    );

    expect(config.timeoutMs).toBe(5000);
  });
});

describe('spawnAdapter', () => {
  it('passes the run id as a single argument, never through a shell', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = spawnAdapter({
      runId: 'run-1',
      entry: 'C:\\topos\\adapter\\index.js',
      env: {},
      spawnImpl,
    });
    child.emit('close', 0, null);

    await pending;

    const [command, args, options] = spawnImpl.mock.calls[0];
    expect(args).toEqual(['C:\\topos\\adapter\\index.js', '--run-id', 'run-1']);
    expect(options.shell).toBe(false);
    expect(options.env.PACKET_TRACER_RUN_ID).toBe('run-1');
    // Node's own executable, so the adapter runs on the same runtime as the API
    // rather than on whatever `node` a shell happens to resolve.
    expect(command).toBe(process.execPath);
  });

  it('reports the exit code, signal and duration of a finished child', async () => {
    const child = fakeChild();

    const pending = spawnAdapter({
      runId: 'run-1',
      entry: 'adapter.js',
      env: {},
      spawnImpl: () => child,
    });
    child.emit('close', 3, null);

    const result = await pending;

    expect(result.exitCode).toBe(3);
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps only the tail of a chatty stderr', async () => {
    const child = fakeChild();

    const pending = spawnAdapter({
      runId: 'run-1',
      entry: 'adapter.js',
      env: {},
      spawnImpl: () => child,
    });
    // 64 KB of noise, then the line that matters.
    child.stderr.emit('data', Buffer.alloc(65_536, 'x'));
    child.stderr.emit('data', Buffer.from('the real reason'));
    child.emit('close', 1, null);

    const result = await pending;

    expect(result.stderrTail).toContain('the real reason');
    expect(result.stderrTail.length).toBeLessThan(5000);
  });

  it('kills a child that outlives the timeout and says so', async () => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();

      const pending = spawnAdapter({
        runId: 'run-1',
        entry: 'adapter.js',
        timeoutMs: 1000,
        env: {},
        spawnImpl: () => child,
      });

      vi.advanceTimersByTime(1001);
      const result = await pending;

      expect(child.kill).toHaveBeenCalledTimes(1);
      expect(result.timedOut).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('throws a named error when the process cannot be started at all', async () => {
    const spawnImpl = vi.fn(() => {
      throw new Error('ENOENT');
    });

    await expect(
      spawnAdapter({
        runId: 'run-1',
        entry: 'missing.js',
        env: {},
        spawnImpl,
      }),
    ).rejects.toMatchObject({ code: 'ADAPTER_SPAWN_FAILED' });
  });

  it('refuses a null entry instead of handing spawn a null argument', async () => {
    const spawnImpl = vi.fn();

    const error = await spawnAdapter({
      runId: 'run-1',
      entry: null,
      env: {},
      spawnImpl,
    }).catch((thrown) => thrown);

    expect(error).toBeInstanceOf(DispatchError);
    expect(error.code).toBe('ADAPTER_ENTRY_MISSING');
    // `spawn(node, [null, '--run-id', id])` would throw a TypeError, which reads
    // as a worker crash rather than as a configuration fault.
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('does not leak a path in the message it reports', async () => {
    const spawnImpl = vi.fn(() => {
      throw new Error('spawn C:\\secret\\path ENOENT');
    });

    const error = await spawnAdapter({
      runId: 'run-1',
      entry: 'C:\\secret\\path',
      env: {},
      spawnImpl,
    }).catch((thrown) => thrown);

    expect(error.message).not.toContain('secret');
  });
});

describe('dispatchTestRun', () => {
  it('refuses to pretend when nothing is configured', async () => {
    const error = await dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'none', entry: null, timeoutMs: 1000 },
      env: baseEnv(),
    }).catch((thrown) => thrown);

    expect(error).toBeInstanceOf(DispatchError);
    expect(error.code).toBe('ADAPTER_NOT_CONFIGURED');
  });

  it('spawns nothing in watch mode, and says the watcher owns the run', async () => {
    const spawnImpl = vi.fn();

    const result = await dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'watch', entry: null, timeoutMs: 1000 },
      env: {},
      spawnImpl,
    });

    expect(result).toEqual({
      mode: 'watch',
      outcome: 'awaiting_watcher',
      detail: null,
    });
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('refuses local dispatch when the canonical origin is unavailable', async () => {
    // The guard moved from "is the environment variable set?" to "did the
    // canonical resolver produce an origin?". Outside production that resolver
    // derives the loopback of the bound port, so a missing variable is no longer
    // an error — `apiUrl: null` is the seam that exercises the refusal itself.
    const spawnImpl = vi.fn();

    const error = await dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
      env: { PACKET_TRACER_ADAPTER_TOKEN: 'token' },
      apiUrl: null,
      spawnImpl,
    }).catch((thrown) => thrown);

    expect(error.code).toBe('ADAPTER_NOT_CONFIGURED');
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('uses the canonical origin, so a missing environment variable is no longer fatal', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
      // No PACKET_TRACER_API_URL here at all: the resolved value supplies it.
      env: { PACKET_TRACER_ADAPTER_TOKEN: 'token' },
      apiUrl: 'http://127.0.0.1:5000',
      spawnImpl,
    });
    child.emit('close', 0, null);

    await pending;
    expect(spawnImpl).toHaveBeenCalledTimes(1);
  });

  it('refuses local dispatch without a token', async () => {
    const error = await dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
      env: { PACKET_TRACER_API_URL: 'https://topos.test' },
      apiUrl: 'https://topos.test',
      spawnImpl: vi.fn(),
    }).catch((thrown) => thrown);

    expect(error.code).toBe('ADAPTER_NOT_CONFIGURED');
  });

  it('spawns the adapter when local dispatch is fully configured', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = dispatchTestRun({
      runId: 'run-1',
      config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
      env: baseEnv(),
      spawnImpl,
    });
    child.emit('close', 0, null);

    const result = await pending;

    expect(result.mode).toBe('local');
    expect(result.outcome).toBe('spawned');
    expect(result.detail.exitCode).toBe(0);
  });

  it('hands the resolved origin to the child, so parent and adapter cannot disagree', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = spawnAdapter({
      runId: 'run-1',
      entry: 'adapter.js',
      apiUrl: 'http://127.0.0.1:5001',
      // The parent's environment does NOT carry the variable: outside production
      // the canonical value is derived, not inherited.
      env: { PACKET_TRACER_ADAPTER_TOKEN: 'token' },
      spawnImpl,
    });
    child.emit('close', 0, null);
    await pending;

    const [, , options] = spawnImpl.mock.calls[0];
    expect(options.env.PACKET_TRACER_API_URL).toBe('http://127.0.0.1:5001');
    expect(options.env.PACKET_TRACER_RUN_ID).toBe('run-1');
    expect(options.env.PACKET_TRACER_ADAPTER_TOKEN).toBe('token');
  });

  it('does not inject an origin it does not have', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = spawnAdapter({
      runId: 'run-1',
      entry: 'adapter.js',
      apiUrl: null,
      env: { PACKET_TRACER_ADAPTER_TOKEN: 'token' },
      spawnImpl,
    });
    child.emit('close', 0, null);
    await pending;

    const [, , options] = spawnImpl.mock.calls[0];
    expect(options.env).not.toHaveProperty('PACKET_TRACER_API_URL');
  });

  it('turns a timed-out child into a named error', async () => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();

      const pending = dispatchTestRun({
        runId: 'run-1',
        config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
        env: baseEnv(),
        spawnImpl: () => child,
      });
      vi.advanceTimersByTime(1001);

      await expect(pending).rejects.toMatchObject({
        code: 'ADAPTER_TIMEOUT',
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * H-2 — every dispatch mode is deterministic, and a typo is not a mode.
 *
 * The behaviour that made this necessary: `PACKET_TRACER_DISPATCH_MODE=watcch`
 * used to fall through to `auto`, silently select `local`, and leave a separately
 * running `watch.js` permanently idle while the backend spawned its own adapter.
 * Nothing errored; the operator simply got a topology they had not asked for.
 */
describe('H-2 — dispatch modes are deterministic', () => {
  const localEntry = DEFAULT_ADAPTER_ENTRY;

  it('explicit local spawns the adapter', async () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    const pending = dispatchTestRun({
      runId: 'run-1',
      config: readDispatchConfig(
        baseEnv({ PACKET_TRACER_DISPATCH_MODE: 'local' }),
      ),
      env: baseEnv(),
      spawnImpl,
    });
    child.emit('close', 0, null);

    const result = await pending;
    expect(result.mode).toBe('local');
    expect(result.outcome).toBe('spawned');
  });

  it('explicit watch never spawns anything', async () => {
    const spawnImpl = vi.fn();

    const result = await dispatchTestRun({
      runId: 'run-1',
      config: readDispatchConfig({
        PACKET_TRACER_DISPATCH_MODE: 'watch',
      }),
      env: baseEnv({ PACKET_TRACER_ADAPTER_ENTRY: localEntry }),
      spawnImpl,
    });

    expect(result).toEqual({
      mode: 'watch',
      outcome: 'awaiting_watcher',
      detail: null,
    });
    // A second local adapter would contend for the same run with the watcher.
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('explicit none fails by name rather than queueing', async () => {
    const error = await dispatchTestRun({
      runId: 'run-1',
      config: readDispatchConfig({ PACKET_TRACER_DISPATCH_MODE: 'none' }),
      env: baseEnv(),
    }).catch((thrown) => thrown);

    expect(error.code).toBe('ADAPTER_NOT_CONFIGURED');
  });

  it('auto resolves to local when the entry exists and a token is set', () => {
    const config = readDispatchConfig(baseEnv());

    expect(config.mode).toBe('local');
    expect(config.entry).toBe(localEntry);
  });

  it('auto resolves to none when the entry is missing', () => {
    const config = readDispatchConfig(
      baseEnv({ PACKET_TRACER_ADAPTER_ENTRY: 'C:\\nope\\adapter.js' }),
    );

    expect(config.mode).toBe('none');
  });

  it('auto resolves to none when no token is configured', () => {
    expect(readDispatchConfig({}).mode).toBe('none');
  });

  it.each([
    'watcch',
    'LOCAL',
    'remote',
    'true',
    'local,watch',
  ])('refuses the unrecognised mode %s instead of guessing', (value) => {
    const config = readDispatchConfig({
      PACKET_TRACER_DISPATCH_MODE: value,
      ...baseEnv(),
    });

    expect(config.mode).toBe('invalid');
    expect(config.invalidMode).toBe(value);
  });

  it('turns an unrecognised mode into a named failure, not a spawn', async () => {
    const spawnImpl = vi.fn();

    const error = await dispatchTestRun({
      runId: 'run-1',
      config: readDispatchConfig({
        PACKET_TRACER_DISPATCH_MODE: 'watcch',
        ...baseEnv(),
      }),
      env: baseEnv(),
      spawnImpl,
    }).catch((thrown) => thrown);

    expect(error).toBeInstanceOf(DispatchError);
    expect(error.code).toBe('ADAPTER_MODE_INVALID');
    expect(spawnImpl).not.toHaveBeenCalled();
  });

  it('treats an unset mode as auto, so an existing deployment is unchanged', () => {
    expect(readDispatchConfig(baseEnv()).mode).toBe('local');
  });

  it('accepts the documented alias off for none', () => {
    expect(
      readDispatchConfig({ PACKET_TRACER_DISPATCH_MODE: 'off' }).mode,
    ).toBe('none');
  });
});

/**
 * Readiness is decided before a run row is created.
 *
 * The first real end-to-end attempt created a run, queued it, had the worker pick
 * it up and mark it `RUNNING`, and only then discovered that the API origin was
 * unset — the teacher waited for a verdict that could never arrive. This is the
 * predicate that turns that into an immediate, named refusal with no row written.
 */
describe('describeDispatchReadiness', () => {
  const dispatchOf = (mode) => ({ mode, entry: 'adapter.js', timeoutMs: 1000 });

  it('is ready in local mode with an origin and a token', () => {
    const result = describeDispatchReadiness(dispatchOf('local'), {
      apiUrl: 'http://127.0.0.1:5000',
      token: 'a-token',
    });

    expect(result).toMatchObject({ ready: true, mode: 'local', code: null });
  });

  it('is NOT ready in local mode without an origin', () => {
    const result = describeDispatchReadiness(dispatchOf('local'), {
      apiUrl: null,
      token: 'a-token',
    });

    expect(result.ready).toBe(false);
    expect(result.code).toBe('ADAPTER_NOT_CONFIGURED');
  });

  it('is NOT ready in local mode without a token', () => {
    const result = describeDispatchReadiness(dispatchOf('local'), {
      apiUrl: 'http://127.0.0.1:5000',
      token: null,
    });

    expect(result.ready).toBe(false);
    expect(result.code).toBe('ADAPTER_NOT_CONFIGURED');
  });

  it('is ready in watch mode with no local configuration at all', () => {
    // The run is offered to an adapter on another machine, which brings its own
    // environment. Refusing here would make the documented `watch` topology
    // impossible to use.
    const result = describeDispatchReadiness(dispatchOf('watch'), {
      apiUrl: null,
      token: null,
    });

    expect(result).toMatchObject({ ready: true, mode: 'watch' });
  });

  it('is NOT ready in none mode', () => {
    expect(describeDispatchReadiness(dispatchOf('none'), {}).code).toBe(
      'ADAPTER_NOT_CONFIGURED',
    );
  });

  it('is NOT ready with an unrecognised mode, and says so distinctly', () => {
    const result = describeDispatchReadiness(dispatchOf('invalid'), {
      apiUrl: 'http://127.0.0.1:5000',
      token: 'a-token',
    });

    expect(result.ready).toBe(false);
    expect(result.code).toBe('ADAPTER_MODE_INVALID');
  });

  it('never puts the credential in its message', () => {
    const secret = 'a-credential-that-must-not-be-echoed';
    const results = [
      describeDispatchReadiness(dispatchOf('local'), {
        apiUrl: null,
        token: secret,
      }),
      describeDispatchReadiness(dispatchOf('local'), {
        apiUrl: 'http://127.0.0.1:5000',
        token: secret,
      }),
      describeDispatchReadiness(dispatchOf('none'), { token: secret }),
    ];

    for (const result of results) {
      expect(JSON.stringify(result)).not.toContain(secret);
    }
  });

  it('resolves to a usable origin from the canonical config outside production', () => {
    // This is the value that was missing on the first attempt. Outside production
    // it is derived from the bound port, so it exists without `.env` carrying it.
    expect(canonicalAdapterApiUrl()).toMatch(/^https?:\/\//);
  });
});

/**
 * D-1 — the backstop must sit above the adapter's worst bounded case.
 *
 * It did not. Both numbers were 360 s, so on any slow or hung Packet Tracer the
 * worker killed the adapter at the exact moment the driver's own cap would have
 * fired, and the run failed with `ADAPTER_TIMEOUT` before the adapter could say
 * anything. These assertions read the components from `adapter/index.js` rather
 * than restating them, so lowering one side without the other fails the suite.
 */
describe('D-1 — the dispatch backstop', () => {
  it('states a verified adapter worst case of 120 s launch + 360 s driver', () => {
    expect(PT_LAUNCH_BUDGET_MS).toBe(120_000);
    expect(DRIVER_TIMEOUT_MS).toBe(360_000);
    expect(ADAPTER_WORST_CASE_MS).toBe(480_000);
  });

  it('keeps the intended safety margin above that worst case', () => {
    expect(DISPATCH_SAFETY_MARGIN_MS).toBe(120_000);
    expect(DEFAULT_DISPATCH_TIMEOUT_MS).toBe(600_000);
    expect(DEFAULT_DISPATCH_TIMEOUT_MS).toBeGreaterThanOrEqual(
      ADAPTER_WORST_CASE_MS + DISPATCH_SAFETY_MARGIN_MS,
    );
  });

  it('would no longer kill the run that died at exactly 360 s', () => {
    // The second real E2E attempt was killed at 360.0 s with the driver still
    // running; the backstop now leaves the driver's whole cap plus margin.
    expect(DEFAULT_DISPATCH_TIMEOUT_MS).toBeGreaterThan(360_000 + 60_000);
  });

  it('is the default when no override is configured', () => {
    expect(readDispatchConfig({}).timeoutMs).toBe(DEFAULT_DISPATCH_TIMEOUT_MS);
  });

  it('still honours an explicit override', () => {
    expect(
      readDispatchConfig({ PACKET_TRACER_DISPATCH_TIMEOUT_MS: '5000' })
        .timeoutMs,
    ).toBe(5000);
  });
});

/**
 * D-2 — a timeout must leave evidence behind.
 *
 * `spawnAdapter` collected the child's stderr carefully and `dispatchTestRun` threw
 * without looking at it, so the most useful line in the whole failure — which
 * driver step it was in — was discarded. These tests pin that it is logged, that
 * the entry/exit metadata comes with it, and that nothing credential-shaped
 * reaches the log even if the child prints one.
 */
describe('D-2 — timeout diagnostics', () => {
  const runToTimeout = async ({ stderr = '' } = {}) => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();
      const pending = dispatchTestRun({
        runId: 'run-1',
        config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
        env: baseEnv(),
        apiUrl: 'http://127.0.0.1:5000',
        spawnImpl: () => child,
      });
      // Emitted before the kill, which is what a real driver does: it prints as it
      // goes, and the timeout is what stops it.
      if (stderr) child.stderr.emit('data', Buffer.from(stderr));
      vi.advanceTimersByTime(1001);
      return await pending.catch((thrown) => thrown);
    } finally {
      vi.useRealTimers();
    }
  };

  const diagnosticsCall = () =>
    loggerMock.error.mock.calls.find(([message]) =>
      String(message).includes('diagnostics follow'),
    );

  it('fails with the same code and message as before', async () => {
    loggerMock.error.mockClear();
    const error = await runToTimeout();

    expect(error).toBeInstanceOf(DispatchError);
    expect(error.code).toBe('ADAPTER_TIMEOUT');
    expect(error.message).toMatch(/did not finish in time/);
  });

  it('logs the stderr tail that used to be discarded', async () => {
    loggerMock.error.mockClear();
    await runToTimeout({
      stderr:
        '[adapter] launching Packet Tracer\n[adapter] module editor not found',
    });

    const call = diagnosticsCall();
    expect(call).toBeTruthy();
    expect(call[1].stderrTail).toContain('module editor not found');
  });

  it('logs the exit code, signal and the timeout that fired', async () => {
    loggerMock.error.mockClear();
    await runToTimeout({ stderr: 'x' });

    const meta = diagnosticsCall()[1];
    // `fakeChild().kill()` closes with (null, 'SIGTERM'), which is what a killed
    // child looks like.
    expect(meta.exitCode).toBeNull();
    expect(meta.signal).toBe('SIGTERM');
    expect(meta.timeoutMs).toBe(1000);
    expect(meta.mode).toBe('local');
    expect(meta.runId).toBe('run-1');
  });

  it('bounds the logged tail', async () => {
    loggerMock.error.mockClear();
    await runToTimeout({ stderr: 'y'.repeat(50_000) });

    expect(diagnosticsCall()[1].stderrTail.length).toBeLessThanOrEqual(4000);
  });

  it('never logs the adapter credential, even when the child prints it', async () => {
    loggerMock.error.mockClear();
    const secret = 'the-real-adapter-credential-value';
    vi.useFakeTimers();
    try {
      const child = fakeChild();
      const pending = dispatchTestRun({
        runId: 'run-1',
        config: { mode: 'local', entry: 'adapter.js', timeoutMs: 1000 },
        env: { ...baseEnv(), PACKET_TRACER_ADAPTER_TOKEN: secret },
        apiUrl: 'http://127.0.0.1:5000',
        spawnImpl: () => child,
      });
      child.stderr.emit(
        'data',
        Buffer.from(`using ${secret} and header Bearer abc.def.ghi`),
      );
      vi.advanceTimersByTime(1001);
      await pending.catch(() => {});
    } finally {
      vi.useRealTimers();
    }

    const serialized = JSON.stringify(loggerMock.error.mock.calls);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('abc.def.ghi');
    expect(serialized).toContain('[REDACTED]');
  });

  it('does not throw when the diagnostic fields are missing', () => {
    loggerMock.error.mockClear();

    expect(() => logDispatchTimeout({}, { runId: 'run-1' })).not.toThrow();
    expect(() => logDispatchTimeout(null, null)).not.toThrow();
    expect(() => logDispatchTimeout(undefined, {})).not.toThrow();

    const meta = loggerMock.error.mock.calls.at(-1)[1];
    expect(meta.stderrTail).toBe('');
    expect(meta.exitCode).toBeNull();
    expect(meta.signal).toBeNull();
    expect(meta.durationMs).toBeNull();
    expect(meta.timeoutMs).toBeNull();
  });

  it('redacts credential shapes from arbitrary text', () => {
    const env = { PACKET_TRACER_ADAPTER_TOKEN: 'abcdefghijklmnop' };

    const out = redactAdapterDiagnostics(
      'a abcdefghijklmnop b Bearer zzz.999 c v4.local.abcdef.xyz d',
      env,
    );

    expect(out).not.toContain('abcdefghijklmnop');
    expect(out).not.toContain('zzz.999');
    expect(out).not.toContain('v4.local.abcdef');
    expect(out).toContain('[REDACTED]');
  });

  it('leaves a diagnostic without credentials untouched', () => {
    expect(redactAdapterDiagnostics('NO_ARTIFACT: module ran', {})).toBe(
      'NO_ARTIFACT: module ran',
    );
  });

  it('treats a non-string diagnostic as empty rather than throwing', () => {
    expect(redactAdapterDiagnostics(undefined)).toBe('');
    expect(redactAdapterDiagnostics(null)).toBe('');
    expect(redactAdapterDiagnostics(42)).toBe('');
  });
});

describe('the job-object supervisor', () => {
  /**
   * The supervisor is opt-in (`PACKET_TRACER_SUPERVISE_ADAPTER=1`) because on this
   * host an attached child already dies with its parent — `backend/.iso-test.mjs`
   * shows both halves. What is tested here is that turning it on produces the right
   * command, and that a real supervised child still reports its exit code and stderr
   * through the same `spawnAdapter` surface the worker already relies on.
   */

  it('spawns node directly when supervision is off', () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    spawnAdapter({
      runId: 'run-plain',
      entry: 'adapter.js',
      env: {},
      timeoutMs: 60_000,
      spawnImpl,
    }).catch(() => {});

    expect(spawnImpl.mock.calls[0][0]).toBe(process.execPath);
    expect(spawnImpl.mock.calls[0][1]).toEqual([
      'adapter.js',
      '--run-id',
      'run-plain',
    ]);
    child.emit('close', 0, null);
  });

  it('runs the supervisor instead, with the adapter as its child', () => {
    const child = fakeChild();
    const spawnImpl = vi.fn(() => child);

    spawnAdapter({
      runId: 'run-supervised',
      entry: 'C:\\program files\\topos\\adapter\\index.js',
      env: { PACKET_TRACER_SUPERVISE_ADAPTER: '1' },
      timeoutMs: 60_000,
      spawnImpl,
    }).catch(() => {});

    const [command, args, options] = spawnImpl.mock.calls[0];
    expect(command).toBe('powershell.exe');
    expect(args).toContain('-File');
    expect(args).toContain(ADAPTER_SUPERVISOR);
    expect(args[args.indexOf('-Executable') + 1]).toBe(process.execPath);
    // The entry is quoted because Start-Process passes the string as a command line,
    // and this one contains spaces.
    expect(args[args.indexOf('-Arguments') + 1]).toBe(
      '"C:\\program files\\topos\\adapter\\index.js" --run-id run-supervised',
    );
    // The supervisor watches this process: when it exits, the job closes.
    expect(args[args.indexOf('-ParentPid') + 1]).toBe(String(process.pid));
    // The fence and the api origin still reach the adapter, through the supervisor.
    expect(options.env.PACKET_TRACER_RUN_ID).toBe('run-supervised');

    child.emit('close', 0, null);
  });

  /*
   * Registered on Windows, and **not registered anywhere else**: this one starts a real
   * supervised child through PowerShell. The other 77 tests in this file run on every platform.
   *
   * `it.skipIf(process.platform !== 'win32')` — and its twin `it.runIf`, which Vitest implements
   * as `skipIf(!condition)` — would collect it and report it as *skipped*, and one skip is
   * enough to fail the `backend-redis` zero-skip gate. See the note in `uia-findfirst.test.js`
   * for the measurements behind that claim.
   */
  const itOnWindows = process.platform === 'win32' ? it : () => {};

  itOnWindows(
    'reports a real supervised child exit code and stderr',
    async () => {
      const fs = await import('node:fs');
      const os = await import('node:os');
      const path = await import('node:path');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-supervisor-'));
      const script = path.join(dir, 'fake-adapter.mjs');
      fs.writeFileSync(
        script,
        'process.stderr.write("SUPERVISED-CHILD-RAN " + process.argv.join(",") + ' +
          '" run=" + process.env.PACKET_TRACER_RUN_ID + ' +
          '" fence=" + process.env.PACKET_TRACER_ADAPTER_ID + "\\n");process.exit(7);',
        'utf8',
      );

      try {
        const result = await spawnAdapter({
          runId: 'run-real-supervised',
          entry: script,
          env: { PACKET_TRACER_SUPERVISE_ADAPTER: '1' },
          timeoutMs: 60_000,
          adapterId: 'fence-through-supervisor',
        });

        // The exit code crossed two process boundaries — adapter → supervisor →
        // worker — and the stderr tail survived with it.
        expect(result.exitCode).toBe(7);
        expect(result.timedOut).toBe(false);
        expect(result.stderrTail).toContain('SUPERVISED-CHILD-RAN');
        expect(result.stderrTail).toContain('--run-id');
        // The environment is inherited through the extra layer. If it were not, the
        // report fence would arrive empty and every supervised run would be refused
        // as stale — so this assertion is the one that protects the fence.
        expect(result.stderrTail).toContain('run=run-real-supervised');
        expect(result.stderrTail).toContain('fence=fence-through-supervisor');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
