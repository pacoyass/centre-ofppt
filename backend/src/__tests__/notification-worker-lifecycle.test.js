import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The worker's lifecycle across a Redis that is not there yet.
 *
 * The failure this covers: `initNotificationWorker` read `isRedisAvailable`
 * once, at boot, and returned null if it was false. A process that started
 * before Redis was reachable therefore never built a worker, and every queued
 * job waited for a restart - a state the log showed 555 times. The connection
 * was never the broken part: `retryStrategy` retries forever, which is why the
 * client recovers by itself.
 *
 * The mock makes `isRedisAvailable` a **getter**, so the module under test sees
 * the value at call time exactly as it does with the real live binding.
 */
const conn = vi.hoisted(() => {
  const state = { available: false };
  const listeners = new Map();

  return {
    state,
    listeners,
    fire: (event) => {
      for (const listener of listeners.get(event) ?? []) listener();
    },
    count: (event) => (listeners.get(event) ?? []).length,
    connection: {
      on(event, listener) {
        const current = listeners.get(event) ?? [];
        current.push(listener);
        listeners.set(event, current);
      },
      removeListener(event, listener) {
        const current = listeners.get(event) ?? [];
        listeners.set(
          event,
          current.filter((candidate) => candidate !== listener),
        );
      },
    },
  };
});

const made = vi.hoisted(() => ({ workers: [], failNext: 0 }));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(name, processor, options) {
      // A construction failure, on demand: the one P1 case that used to reach
      // the process as an uncaughtException.
      if (made.failNext > 0) {
        made.failNext -= 1;
        throw new Error('worker construction failed');
      }

      this.name = name;
      this.processor = processor;
      this.options = options;
      this.closed = false;
      this.handlers = {};
      made.workers.push(this);
    }

    on(event, handler) {
      this.handlers[event] = handler;
      return this;
    }

    async close() {
      this.closed = true;
    }
  },
}));

vi.mock('../queues/connection.js', () => ({
  // A getter, not a value: the worker module must read the current availability
  // on every call, which is what makes the recovery work without a restart.
  get isRedisAvailable() {
    return conn.state.available;
  },
  redisConnection: conn.connection,
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    sendNewLoginAlert: vi.fn(),
    sendMfaAlert: vi.fn(),
    sendMfaReminder: vi.fn(),
    sendVerificationEmail: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendTeamInvitation: vi.fn(),
  },
}));

/**
 * Loaded fresh per test: `stopped`, `listeningForReady` and the worker handle
 * are module state, and a shutdown has to be observed from a clean slate.
 */
const load = async () => {
  vi.resetModules();
  const workerModule = await import('../queues/workers/notification.worker.js');
  return workerModule;
};

beforeEach(() => {
  // The logger mock is one object shared by every load, so its call counts have
  // to be cleared or each test inherits the previous one's lines.
  vi.clearAllMocks();
  made.workers.length = 0;
  made.failNext = 0;
  conn.listeners.clear();
  conn.state.available = false;
});

describe('a Redis that is not there at boot', () => {
  it('returns no worker and does not throw', async () => {
    const { initNotificationWorker } = await load();

    // The process must still start serving traffic.
    expect(() => initNotificationWorker()).not.toThrow();
    expect(made.workers).toHaveLength(0);
  });

  it('builds the worker the moment Redis becomes ready', async () => {
    const { initNotificationWorker } = await load();
    initNotificationWorker();
    expect(made.workers).toHaveLength(0);

    conn.state.available = true;
    conn.fire('ready');

    expect(made.workers).toHaveLength(1);
  });

  it('attaches one listener however many times it is asked to start', async () => {
    const { initNotificationWorker } = await load();

    initNotificationWorker();
    initNotificationWorker();
    initNotificationWorker();

    // Three calls, one listener: otherwise a single `ready` would build three
    // workers, and each worker duplicates the connection for its blocking reads.
    expect(conn.count('ready')).toBe(1);
  });
});

describe('one worker, however many times readiness is announced', () => {
  it('starts immediately when Redis is already ready', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();

    const worker = initNotificationWorker();

    expect(made.workers).toHaveLength(1);
    expect(worker).toBe(made.workers[0]);
    // No listener was needed, so none was attached.
    expect(conn.count('ready')).toBe(0);
  });

  it('does not build a second worker when ready fires twice', async () => {
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    conn.state.available = true;
    conn.fire('ready');
    // A reconnect announces `ready` again; that is the same worker continuing.
    conn.fire('ready');

    expect(made.workers).toHaveLength(1);
  });

  it('does not build a second worker when initialised again after starting', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();

    initNotificationWorker();
    initNotificationWorker();

    expect(made.workers).toHaveLength(1);
  });
});

describe('shutdown', () => {
  it('closes the worker, detaches the listener and refuses to restart', async () => {
    conn.state.available = true;
    const { initNotificationWorker, closeNotificationWorker } = await load();

    initNotificationWorker();
    const worker = made.workers[0];

    await closeNotificationWorker();

    // The running job is waited for rather than abandoned.
    expect(worker.closed).toBe(true);
    // Nothing is left listening, so a late `ready` cannot rebuild a worker whose
    // connection is about to be closed.
    expect(conn.count('ready')).toBe(0);

    conn.fire('ready');
    expect(made.workers).toHaveLength(1);

    // And an explicit late start is refused too - and leaves nothing behind.
    // A listener re-attached here would outlive the process' own shutdown.
    expect(initNotificationWorker()).toBeNull();
    expect(made.workers).toHaveLength(1);
    expect(conn.count('ready')).toBe(0);
  });

  it('is safe when nothing ever started', async () => {
    const { closeNotificationWorker } = await load();

    await expect(closeNotificationWorker()).resolves.toBeUndefined();
    expect(conn.count('ready')).toBe(0);
  });

  it('does not throw when the worker was never created but a listener was', async () => {
    const { initNotificationWorker, closeNotificationWorker } = await load();
    initNotificationWorker();

    await expect(closeNotificationWorker()).resolves.toBeUndefined();

    // The pending listener is what had to go; no worker existed to close.
    expect(conn.count('ready')).toBe(0);
    expect(made.workers).toHaveLength(0);
  });
});

describe('a worker that cannot be constructed does not take the process down', () => {
  it('absorbs the failure at boot and leaves the listener armed', async () => {
    made.failNext = 1;
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    const { logger } = await import('../core/utils/logger.js');

    // The caller is an `app.listen` callback: a throw here would arrive as an
    // uncaughtException and exit the process.
    expect(() => initNotificationWorker()).not.toThrow();
    expect(made.workers).toHaveLength(0);

    expect(logger.error).toHaveBeenCalledWith(
      '[WORKER] Could not create the notification worker',
      expect.objectContaining({ error: expect.any(Error) }),
    );
    // Still armed, so the next readiness announcement retries.
    expect(conn.count('ready')).toBe(1);
  });

  it('retries when initialisation is asked for again after a failure', async () => {
    made.failNext = 1;
    conn.state.available = true;
    const { initNotificationWorker } = await load();

    // First attempt consumes the failure and reports no worker.
    expect(initNotificationWorker()).toBeNull();
    expect(made.workers).toHaveLength(0);

    // The second is a fresh attempt, not a permanently poisoned state.
    expect(initNotificationWorker()).not.toBeNull();
    expect(made.workers).toHaveLength(1);
  });

  it('absorbs a failure raised inside the readiness listener', async () => {
    made.failNext = 1;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    // An EventEmitter listener that throws is an uncaughtException.
    conn.state.available = true;
    expect(() => conn.fire('ready')).not.toThrow();
    expect(made.workers).toHaveLength(0);

    // The next announcement is a fresh attempt, and this one succeeds.
    conn.fire('ready');
    expect(made.workers).toHaveLength(1);
  });
});

describe('worker errors reach the structured log', () => {
  it('reports an emitted error through the logger', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    const { logger } = await import('../core/utils/logger.js');
    made.workers[0].handlers.error(new Error('blocking connection lost'));

    // Without the listener BullMQ falls back to `console.error`
    // (`queue-base.js:89`), which carries no timestamp and no service field.
    expect(logger.error).toHaveBeenCalledWith(
      '[WORKER] Worker error: blocking connection lost',
    );
  });

  it('subscribes to error and ready alongside completed and failed', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    expect(Object.keys(made.workers[0].handlers).sort()).toEqual([
      'completed',
      'error',
      'failed',
      'ready',
    ]);
  });

  it('reports a connection outage once, not once per retry', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    const { logger } = await import('../core/utils/logger.js');
    const { error } = made.workers[0].handlers;

    // A six-minute outage against the retry interval produced 402 identical
    // lines; the loop cannot say anything the first one did not.
    for (let attempt = 0; attempt < 50; attempt += 1) {
      error(new Error('connect ECONNREFUSED 127.0.0.1:6401'));
    }

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[WORKER] Cannot reach Redis'),
    );
  });

  it('reports a later outage again, after a reconnect re-arms it', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    const { logger } = await import('../core/utils/logger.js');
    const { error, ready } = made.workers[0].handlers;

    error(new Error('connect ECONNREFUSED 127.0.0.1:6401'));
    error(new Error('connect ECONNREFUSED 127.0.0.1:6401'));
    expect(logger.error).toHaveBeenCalledTimes(1);

    // Recovered: the episode is over...
    ready();
    // ...so the next outage is new information, and is reported once.
    error(new Error('connect ECONNREFUSED 127.0.0.1:6401'));
    expect(logger.error).toHaveBeenCalledTimes(2);
    error(new Error('connect ECONNREFUSED 127.0.0.1:6401'));
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('keeps a per-job error unthrottled, because each one is distinct', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    const { logger } = await import('../core/utils/logger.js');
    const { error } = made.workers[0].handlers;

    // Not a connection failure, so the latch must not swallow it.
    error(new Error('job lock lost'));
    error(new Error('job lock lost'));

    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      '[WORKER] Worker error: job lock lost',
    );
  });
});

describe('the processor rethrows, so BullMQ records the failure', () => {
  it('rejects with the sender error', async () => {
    conn.state.available = true;
    const { initNotificationWorker } = await load();
    initNotificationWorker();

    const { EmailService } = await import('../core/utils/email.service.js');
    const refusal = new Error('550 mailbox unavailable');
    EmailService.sendMfaReminder.mockRejectedValue(refusal);

    await expect(
      made.workers[0].processor({
        name: 'email:mfa-reminder',
        data: { to: 'to@example.test', userId: 'u1' },
        id: 'job-1',
      }),
    ).rejects.toBe(refusal);
  });
});
