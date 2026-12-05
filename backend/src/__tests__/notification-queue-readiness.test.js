import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The queue-readiness preflight.
 *
 * `addNotificationJob` has two branches: hand the job to BullMQ, or - when Redis
 * is not available - send it over SMTP inline. Only the first is retryable and
 * observable, so a caller that must not email a member unless the send is queued
 * checks `isNotificationQueueReady()` and refuses when it is false.
 *
 * That check is worth nothing unless it agrees with the branch the send actually
 * takes, which is what these tests pin: each one asserts the predicate and then
 * drives the real `addNotificationJob` through the same module state to see which
 * branch it chose.
 */
const conn = vi.hoisted(() => ({ available: false }));
const queueAdd = vi.hoisted(() => vi.fn());
const queueCtor = vi.hoisted(() => vi.fn());

vi.mock('../queues/connection.js', () => ({
  // A getter, not a value: the module under test must re-read the flag on every
  // call, exactly as it re-reads the real `export let isRedisAvailable` binding.
  get isRedisAvailable() {
    return conn.available;
  },
  redisConnection: {},
}));

vi.mock('bullmq', () => ({
  Queue: class {
    constructor(...args) {
      queueCtor(...args);
    }

    add(...args) {
      return queueAdd(...args);
    }

    // The producer subscribes to `error` so BullMQ's own fallback
    // (`console.error`, queue-base.js:89) is not the only record. Nothing in
    // this suite emits it.
    on() {
      return this;
    }
  },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../core/utils/email.service.js', () => ({
  EmailService: {
    bestEffort: vi.fn(async (_label, send) => {
      try {
        return await send();
      } catch {
        return false;
      }
    }),

    sendVerificationEmail: vi.fn(),
    sendMfaAlert: vi.fn(),
    sendNewLoginAlert: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendTeamInvitation: vi.fn(),
  },
}));

const {
  isNotificationQueueReady,
  addNotificationJob,
  enqueueReminderNotification,
} = await import('../queues/notification.queue.js');
const { EmailService } = await import('../core/utils/email.service.js');
const { logger } = await import('../core/utils/logger.js');

const PAYLOAD = {
  to: 'member@example.org',
  link: 'https://example.org/verify?token=raw-token',
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('isNotificationQueueReady', () => {
  it('is false when Redis is unavailable, and the send goes inline', async () => {
    conn.available = false;

    expect(isNotificationQueueReady()).toBe(false);

    await addNotificationJob('email:verification', PAYLOAD);

    // The predicate predicted the offline branch. This is the branch a reminder
    // must refuse to take, because it reaches SMTP from the request itself.
    expect(EmailService.sendVerificationEmail).toHaveBeenCalledWith(
      PAYLOAD.to,
      PAYLOAD.link,
    );
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('is true when Redis is available, and the send is queued instead', async () => {
    conn.available = true;

    expect(isNotificationQueueReady()).toBe(true);

    await addNotificationJob('email:verification', PAYLOAD);

    expect(queueAdd).toHaveBeenCalledTimes(1);
    // The inline branch was not taken, so nothing reached SMTP directly.
    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('follows the flag when it drops, so the check is not a boot snapshot', async () => {
    conn.available = true;
    expect(isNotificationQueueReady()).toBe(true);

    conn.available = false;
    expect(isNotificationQueueReady()).toBe(false);

    await addNotificationJob('email:verification', PAYLOAD);
    expect(EmailService.sendVerificationEmail).toHaveBeenCalled();
    expect(queueAdd).not.toHaveBeenCalled();
  });

  it('queues the job under its own type, with retries', async () => {
    conn.available = true;

    await addNotificationJob('email:verification', PAYLOAD);

    const [type, payload, options] = queueAdd.mock.calls[0];
    expect(type).toBe('email:verification');
    expect(payload).toEqual(PAYLOAD);
    expect(options).toMatchObject({ attempts: 3 });
  });

  it('says nothing about a failed add, which addNotificationJob swallows', async () => {
    // The honest limit of a preflight check: the queue is reachable, the add
    // still fails, and `addNotificationJob` returns normally. A caller must not
    // read its own earlier `true` as evidence that the email was sent.
    conn.available = true;
    queueAdd.mockRejectedValueOnce(new Error('redis went away'));

    expect(isNotificationQueueReady()).toBe(true);
    await expect(
      addNotificationJob('email:verification', PAYLOAD),
    ).resolves.toBeUndefined();

    // Swallowed: no throw, and nothing fell back to SMTP either.
    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });
});

describe('enqueueReminderNotification reports what actually happened', () => {
  it('reports unavailable when the queue is not ready, and never falls back to SMTP', async () => {
    conn.available = false;

    await expect(
      enqueueReminderNotification('email:mfa-reminder', PAYLOAD),
    ).resolves.toEqual({ status: 'unavailable', jobId: null });

    // The same call with a type `sendDirectly` knows. That type is not the
    // reminder's, but it is the one that proves the branch is unreachable: an
    // inline fallback here would post a real mail, and the assertion below
    // would see it. `email:mfa-reminder` alone cannot prove that, because
    // `sendDirectly` has no case for it and would only warn.
    await expect(
      enqueueReminderNotification('email:verification', PAYLOAD),
    ).resolves.toEqual({ status: 'unavailable', jobId: null });

    expect(queueAdd).not.toHaveBeenCalled();
    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
    expect(EmailService.sendMfaAlert).not.toHaveBeenCalled();
    // Entering `sendDirectly` at all is visible even for an unknown type.
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reports queued once queue.add resolves', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'job-42' });

    await expect(
      enqueueReminderNotification('email:mfa-reminder', PAYLOAD),
    ).resolves.toEqual({ status: 'queued', jobId: 'job-42' });

    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('returns the real job id when the queue assigned one', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'bull-7f3a' });

    const outcome = await enqueueReminderNotification(
      'email:mfa-reminder',
      PAYLOAD,
    );

    expect(outcome.jobId).toBe('bull-7f3a');
  });

  it('stays queued when the queue returned no id, and invents none', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue(undefined);

    const outcome = await enqueueReminderNotification(
      'email:mfa-reminder',
      PAYLOAD,
    );

    // A missing id is not a failed enqueue.
    expect(outcome).toEqual({ status: 'queued', jobId: null });
  });

  it('reports enqueue_failed when queue.add rejects, with no SMTP fallback', async () => {
    conn.available = true;
    queueAdd.mockRejectedValue(new Error('connection reset'));

    await expect(
      enqueueReminderNotification('email:mfa-reminder', PAYLOAD),
    ).resolves.toEqual({ status: 'enqueue_failed', jobId: null });

    // Again with a type the inline sender knows, so a fallback in this catch
    // would post a real mail rather than passing unnoticed.
    await expect(
      enqueueReminderNotification('email:verification', PAYLOAD),
    ).resolves.toEqual({ status: 'enqueue_failed', jobId: null });

    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
    expect(EmailService.sendMfaAlert).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('queues under its own type with the existing retry policy', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'job-1' });

    await enqueueReminderNotification('email:mfa-reminder', PAYLOAD);

    const [type, payload, options] = queueAdd.mock.calls[0];
    expect(type).toBe('email:mfa-reminder');
    expect(payload).toEqual(PAYLOAD);
    expect(options).toEqual({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      // Retention is asserted here rather than left implicit: without it BullMQ
      // keeps every completed job forever, and these payloads carry the links
      // whose tokens are the credential.
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 86400, count: 5000 },
    });
  });

  it('does not let a completed job keep its payload indefinitely', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'job-1' });

    await addNotificationJob('email:verification', PAYLOAD);
    await enqueueReminderNotification('email:verification', PAYLOAD);

    // Both senders, because a fix applied to only one of them would leave the
    // other accumulating credentials.
    for (const [, , options] of queueAdd.mock.calls) {
      expect(options.removeOnComplete).toBeDefined();
      expect(options.removeOnFail).toBeDefined();
    }
  });

  it('logs the failure without the payload, the address or the token', async () => {
    conn.available = true;
    queueAdd.mockRejectedValue(new Error('connection reset'));

    await enqueueReminderNotification('email:mfa-reminder', PAYLOAD);

    expect(logger.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(logger.error.mock.calls);
    expect(logged).toContain('email:mfa-reminder');
    expect(logged).toContain('connection reset');
    expect(logged).not.toContain(PAYLOAD.to);
    expect(logged).not.toContain('raw-token');
  });
});

describe('enqueueReminderNotification follows readiness after initialization', () => {
  it('drops to unavailable and recovers, reusing one queue instance', async () => {
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'job-1' });
    expect(
      (await enqueueReminderNotification('email:mfa-reminder', PAYLOAD)).status,
    ).toBe('queued');
    const builds = queueCtor.mock.calls.length;

    conn.available = false;
    expect(
      await enqueueReminderNotification('email:mfa-reminder', PAYLOAD),
    ).toEqual({ status: 'unavailable', jobId: null });
    // Readiness is not a boot snapshot: the drop is observed immediately, and
    // nothing was queued or sent while it was down.
    expect(queueAdd).toHaveBeenCalledTimes(1);
    expect(EmailService.sendVerificationEmail).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();

    conn.available = true;
    expect(
      (await enqueueReminderNotification('email:mfa-reminder', PAYLOAD)).status,
    ).toBe('queued');
    // Recovery reuses the memoised client rather than building a second one.
    expect(queueCtor.mock.calls.length).toBe(builds);
  });
});

describe('addNotificationJob keeps its existing behaviour', () => {
  it('still returns undefined in both branches, and keeps its inline SMTP path', async () => {
    // Not migrated to the reporting entry point: current consumers depend on a
    // promise that resolves either way.
    conn.available = true;
    queueAdd.mockResolvedValue({ id: 'job-9' });
    await expect(
      addNotificationJob('email:verification', PAYLOAD),
    ).resolves.toBeUndefined();

    conn.available = false;
    await expect(
      addNotificationJob('email:verification', PAYLOAD),
    ).resolves.toBeUndefined();
    expect(EmailService.sendVerificationEmail).toHaveBeenCalledWith(
      PAYLOAD.to,
      PAYLOAD.link,
    );
  });
});
