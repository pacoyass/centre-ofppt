import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What the notification worker does with a failed send.
 *
 * This is the half that was broken: the worker awaits a sender inside its own
 * `try`, so as long as the sender resolved `false` the job completed, the
 * failed-job handler never ran, and the `attempts: 3` policy on every queued job
 * never retried. A job record said completed while nothing had been delivered.
 *
 * `initNotificationWorker` builds a BullMQ `Worker`; the processor is captured
 * from the constructor and driven directly. No Redis is involved - the
 * connection module is replaced, which is the same value the worker reads.
 */
const worker = vi.hoisted(() => ({ processor: null }));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(_name, processor) {
      worker.processor = processor;
    }

    on() {
      return this;
    }
  },
}));

vi.mock('../queues/connection.js', () => ({
  isRedisAvailable: true,
  redisConnection: {},
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const senders = vi.hoisted(() => ({
  sendMfaReminder: vi.fn(),
  sendVerificationEmail: vi.fn(),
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

    sendNewLoginAlert: vi.fn(),
    sendMfaAlert: vi.fn(),
    sendMfaReminder: senders.sendMfaReminder,
    sendVerificationEmail: senders.sendVerificationEmail,
    sendPasswordResetEmail: vi.fn(),
    sendTeamInvitation: vi.fn(),
  },
}));

const { initNotificationWorker } = await import(
  '../queues/workers/notification.worker.js'
);
const { logger } = await import('../core/utils/logger.js');

const job = (name, data) => ({ name, data, id: 'job-1' });
const reminderJob = () =>
  job('email:mfa-reminder', { to: 'to@example.test', userId: 'u1' });

// One worker for the whole file. Initialisation is idempotent by design now, so
// calling it per test would hand back the same instance and leave the captured
// processor pointing at a constructor that never ran again.
initNotificationWorker();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the worker lets the failure reach BullMQ', () => {
  it('rejects when the reminder could not be sent', async () => {
    const refusal = new Error('550 mailbox unavailable');
    senders.sendMfaReminder.mockRejectedValue(refusal);

    // A resolved processor would mark the job completed and skip the retry.
    await expect(worker.processor(reminderJob())).rejects.toBe(refusal);

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[WORKER] Job job-1 failed'),
    );
  });

  it('rejects when a verification email could not be sent', async () => {
    senders.sendVerificationEmail.mockRejectedValue(new Error('421 timeout'));

    await expect(
      worker.processor(
        job('email:verification', { to: 'to@example.test', link: 'https://x' }),
      ),
    ).rejects.toThrow('421 timeout');
  });

  it('completes when the message was sent', async () => {
    senders.sendMfaReminder.mockResolvedValue(true);

    await expect(worker.processor(reminderJob())).resolves.toBeUndefined();

    expect(logger.error).not.toHaveBeenCalled();
  });

  it('completes when the recipient opted out, so no retry is scheduled', async () => {
    // The preference gate resolves `undefined` and never reaches the provider.
    // That is a deliberate non-send, not a failure: retrying three times would
    // overrule the account's own choice.
    senders.sendMfaReminder.mockResolvedValue(undefined);

    await expect(worker.processor(reminderJob())).resolves.toBeUndefined();

    expect(logger.error).not.toHaveBeenCalled();
  });
});
