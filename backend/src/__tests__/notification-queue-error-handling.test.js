import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The producer's two failure modes.
 *
 * `getQueue()` used to build the queue in one expression with no guard, and
 * `enqueueReminderNotification` called it *before* its own `try`. A construction
 * failure therefore reached the reminder route as a thrown error - a 500 for an
 * operator who only asked for a reminder - instead of the `unavailable` answer
 * every caller already handles.
 *
 * The second half is quieter: without an `error` listener BullMQ catches the
 * unhandled event itself and writes it to `console.error`
 * (`queue-base.js:89`), so the failure never reaches the structured log.
 */
const made = vi.hoisted(() => ({ queues: [], failNext: 0 }));

vi.mock('bullmq', () => ({
  Queue: class {
    constructor(name, options) {
      if (made.failNext > 0) {
        made.failNext -= 1;
        throw new Error('queue construction failed');
      }

      this.name = name;
      this.options = options;
      this.handlers = {};
      this.add = vi.fn().mockResolvedValue({ id: 'job-1' });
      made.queues.push(this);
    }

    on(event, handler) {
      this.handlers[event] = handler;
      return this;
    }
  },
}));

const conn = vi.hoisted(() => ({ available: true }));

vi.mock('../queues/connection.js', () => ({
  get isRedisAvailable() {
    return conn.available;
  },
  redisConnection: {},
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

/** Fresh module per test: the cached queue is module state. */
const load = async () => {
  vi.resetModules();
  return await import('../queues/notification.queue.js');
};

beforeEach(() => {
  made.queues.length = 0;
  made.failNext = 0;
  conn.available = true;
});

describe('a queue that cannot be built is "unavailable", not an exception', () => {
  it('answers false from the readiness check instead of throwing', async () => {
    made.failNext = 1;
    const { isNotificationQueueReady } = await load();

    // One call, two assertions: this is invoked straight from the reminder
    // service, inside a request, and a second call would already be the retry.
    let answer;
    expect(() => {
      answer = isNotificationQueueReady();
    }).not.toThrow();
    expect(answer).toBe(false);
  });

  it('reports unavailable from the reminder enqueue', async () => {
    made.failNext = 1;
    const { enqueueReminderNotification } = await load();

    await expect(
      enqueueReminderNotification('email:verification', { to: 'a@b.test' }),
    ).resolves.toEqual({ status: 'unavailable', jobId: null });
  });

  it('logs the construction failure for an operator to find', async () => {
    made.failNext = 1;
    const { isNotificationQueueReady } = await load();
    const { logger } = await import('../core/utils/logger.js');

    isNotificationQueueReady();

    expect(logger.error).toHaveBeenCalledWith(
      '[Queue] Could not create the notification queue',
      expect.objectContaining({ error: expect.any(Error) }),
    );
  });

  it('tries again on the next call instead of staying poisoned', async () => {
    made.failNext = 1;
    const { enqueueReminderNotification, isNotificationQueueReady } =
      await load();

    // First attempt fails, nothing is cached.
    expect(isNotificationQueueReady()).toBe(false);

    // The second builds and queues.
    expect(isNotificationQueueReady()).toBe(true);
    await expect(
      enqueueReminderNotification('email:verification', { to: 'a@b.test' }),
    ).resolves.toEqual({ status: 'queued', jobId: 'job-1' });
    expect(made.queues).toHaveLength(1);
  });

  it('reuses the queue it built rather than creating one per job', async () => {
    const { enqueueReminderNotification } = await load();

    await enqueueReminderNotification('email:mfa-reminder', { to: 'a@b.test' });
    await enqueueReminderNotification('email:mfa-reminder', { to: 'a@b.test' });

    // Each Queue is an extra connection; one is enough.
    expect(made.queues).toHaveLength(1);
  });
});

describe('queue errors reach the structured log', () => {
  it('reports an emitted error through the logger', async () => {
    const { isNotificationQueueReady } = await load();
    const { logger } = await import('../core/utils/logger.js');

    isNotificationQueueReady();
    made.queues[0].handlers.error(new Error('connection reset'));

    expect(logger.error).toHaveBeenCalledWith(
      '[Queue] Queue error: connection reset',
    );
  });
});
