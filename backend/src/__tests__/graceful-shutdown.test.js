import { describe, expect, it, vi } from 'vitest';

import {
  createShutdown,
  SHUTDOWN_SIGNALS,
} from '../core/lifecycle/graceful-shutdown.js';

/**
 * The shutdown sequence's **order**, which is the property that broke.
 *
 * The sequence used to be one `Promise.allSettled` over everything, so the HTTP
 * server closed at the same time as the worker stopped. A Packet Tracer build reports
 * by POSTing to that server: closing it first made the report fail, the run never
 * reached a verdict, and the worker waited out its full 600-second timeout. Measured
 * on a real interrupted run: an **eleven-minute** shutdown and a run recorded
 * `ADAPTER_NO_REPORT`, for a build that had already finished its work.
 *
 * Reordered, the same interruption took **52 seconds** and recorded `PASSED`.
 *
 * That fix had no test, because the sequence was a closure inside `index.js`, which
 * starts a server on import. These tests exist so it cannot silently regress: they
 * record the order of the injected collaborators and assert the one thing that
 * matters.
 */

/** Records each call in sequence and resolves after `delayMs`. */
function harness({ delayMs = 0 } = {}) {
  const order = [];
  const step =
    (name) =>
    async (...args) => {
      order.push(name);
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      void args;
      return name;
    };

  const deps = {
    closeNotificationWorker: vi.fn(step('closeNotificationWorker')),
    closePacketTracerWorker: vi.fn(step('closePacketTracerWorker')),
    closeServer: vi.fn(step('closeServer')),
    disconnectDatabase: vi.fn(step('disconnectDatabase')),
    closeRedisClient: vi.fn(step('closeRedisClient')),
    closeRedisConnection: vi.fn(step('closeRedisConnection')),
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    exit: vi.fn(),
  };

  return { deps, order };
}

describe('createShutdown — the order is the point', () => {
  it('stops the Packet Tracer worker while the server is still accepting', async () => {
    const { deps, order } = harness();

    await createShutdown(deps)('SIGINT');

    // The exact regression: the worker must have finished before the server is
    // closed, because the in-flight build reports to that server.
    expect(order.indexOf('closePacketTracerWorker')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('closeServer')).toBeGreaterThan(
      order.indexOf('closePacketTracerWorker'),
    );
    // And the verdict it writes needs the database, so that waits too.
    expect(order.indexOf('disconnectDatabase')).toBeGreaterThan(
      order.indexOf('closePacketTracerWorker'),
    );
  });

  it('stops accepting new work before it stops the build', async () => {
    const { deps, order } = harness();

    await createShutdown(deps)('SIGINT');

    expect(order.indexOf('closeNotificationWorker')).toBeLessThan(
      order.indexOf('closePacketTracerWorker'),
    );
  });

  it('still finishes the sequence when a step throws', async () => {
    const { deps, order } = harness();
    deps.closeServer.mockRejectedValueOnce(new Error('the socket is wedged'));

    await createShutdown(deps)('SIGINT');

    // A failing step must not strand the process half shut down with no exit.
    expect(order).toContain('disconnectDatabase');
    expect(order).toContain('closeRedisConnection');
    expect(deps.exit).toHaveBeenCalledWith(0);
    expect(deps.logger.error).toHaveBeenCalledWith(
      '[Shutdown] closeServer failed',
      { message: 'the socket is wedged' },
    );
  });

  it('runs once, so two signals arriving together cannot race', async () => {
    const { deps } = harness({ delayMs: 5 });
    const shutdown = createShutdown(deps);

    await Promise.all([shutdown('SIGINT'), shutdown('SIGTERM')]);

    expect(deps.closePacketTracerWorker).toHaveBeenCalledTimes(1);
    expect(deps.closeServer).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledTimes(1);
  });

  it('exits with the code it was given', async () => {
    const { deps } = harness();

    await createShutdown(deps)('uncaughtException', 1);

    expect(deps.exit).toHaveBeenCalledWith(1);
    expect(deps.logger.info).toHaveBeenCalledWith(
      '[Shutdown] uncaughtException',
    );
  });

  it('waits for a slow build rather than cutting it short', async () => {
    const { deps, order } = harness();
    // A build that takes measurable time, like a real one.
    deps.closePacketTracerWorker.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            order.push('closePacketTracerWorker');
            resolve();
          }, 40);
        }),
    );

    await createShutdown(deps)('SIGINT');

    // Closing on a deadline instead would lose the verdict this whole ordering
    // exists to protect.
    expect(order.indexOf('closeServer')).toBeGreaterThan(
      order.indexOf('closePacketTracerWorker'),
    );
  });
});

describe('SHUTDOWN_SIGNALS — the ones a platform actually delivers', () => {
  /**
   * The list is a claim about the platforms, so it is asserted against the
   * measurements in `backend/.windows-signals.mjs` rather than against intuition.
   * Writing this file is how a wrong claim — "closing the console produces SIGHUP on
   * Windows" — was caught: the measurement showed the process simply keeps running.
   */

  it('registers SIGINT, which is what Ctrl+C produces', () => {
    // Measured: Ctrl+C -> SIGINT -> the handler runs and the process exits.
    expect(SHUTDOWN_SIGNALS).toContain('SIGINT');
  });

  it('registers SIGBREAK, the second usable trigger on Windows', () => {
    // Measured: Ctrl+Break -> SIGBREAK -> the handler runs and the process exits.
    expect(SHUTDOWN_SIGNALS).toContain('SIGBREAK');
  });

  it('keeps SIGTERM for the platforms where it works', () => {
    // Registered everywhere because a container runtime sends it. On Windows it can
    // never fire: `process.kill(pid, 'SIGTERM')` resolves to TerminateProcess and no
    // handler runs — measured, with the listener registered and never called.
    expect(SHUTDOWN_SIGNALS).toContain('SIGTERM');
  });

  it('keeps SIGHUP for POSIX, where it is the terminal hangup', () => {
    // Present, but do not read it as a Windows trigger: closing a console window was
    // measured to deliver nothing at all, and the process kept running.
    expect(SHUTDOWN_SIGNALS).toContain('SIGHUP');
  });

  it('registers exactly those four, so a signal is not silently dropped', () => {
    expect([...SHUTDOWN_SIGNALS].sort()).toEqual([
      'SIGBREAK',
      'SIGHUP',
      'SIGINT',
      'SIGTERM',
    ]);
  });

  it('is frozen, so the wiring cannot be changed at runtime', () => {
    expect(Object.isFrozen(SHUTDOWN_SIGNALS)).toBe(true);
  });
});
