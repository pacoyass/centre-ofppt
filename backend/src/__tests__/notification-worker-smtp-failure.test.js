import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A and B together: a real SMTP failure reaches BullMQ.
 *
 * The two halves were verified separately - `sendEmail` throws, the worker
 * rethrows - and each could pass while the pair did not, because the seam
 * between them is the thing that was broken. Here nothing between the transport
 * and the worker is stubbed: the real `EmailService`, the real
 * `shouldSendEmail` gate and the real worker module are driven, and only
 * `nodemailer` (the provider) and `bullmq` (the queue) are replaced.
 *
 * Before the fix this exact path resolved, so BullMQ recorded a completed job,
 * never retried, and the operator had already been told "queued for delivery".
 */
const sendMail = vi.hoisted(() => vi.fn());
const created = vi.hoisted(() => ({ workers: [] }));

vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

// The preference gate reads this; no user row means "allowed", which is the
// documented fail-open behaviour and keeps the path focused on delivery.
vi.mock('../core/config/prisma.js', () => ({
  default: { user: { findUnique: vi.fn().mockResolvedValue(null) } },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('bullmq', () => ({
  Worker: class {
    constructor(_name, processor) {
      this.processor = processor;
      created.workers.push(this);
    }

    on() {
      return this;
    }

    async close() {}
  },
}));

vi.mock('../queues/connection.js', () => ({
  isRedisAvailable: true,
  redisConnection: { on: () => {}, removeListener: () => {} },
}));

const { initNotificationWorker } = await import(
  '../queues/workers/notification.worker.js'
);
const { logger } = await import('../core/utils/logger.js');

initNotificationWorker();
const processor = created.workers[0].processor;

const reminderJob = () => ({
  name: 'email:mfa-reminder',
  data: { to: 'member@example.test', userId: 'u1' },
  id: 'job-7',
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('a refused message makes the job fail, not complete', () => {
  it('rejects with the provider error, so the three attempts can run', async () => {
    const refusal = new Error('550 5.7.1 relay refused');
    sendMail.mockRejectedValue(refusal);

    await expect(processor(reminderJob())).rejects.toBe(refusal);

    // The provider was actually reached - this is the real sender, not a stub.
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].subject).toBe(
      'Enable two-factor authentication',
    );

    // And the failure is visible in the two places an operator can see it.
    expect(logger.error).toHaveBeenCalledWith(
      'Email send failed',
      expect.objectContaining({ error: refusal }),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[WORKER] Job job-7 failed'),
    );
  });

  it('completes when the provider accepts the message', async () => {
    sendMail.mockResolvedValue({ messageId: '<ok@example.test>' });

    await expect(processor(reminderJob())).resolves.toBeUndefined();

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Email sent to member@example.test'),
    );
  });

  it('completes without reaching the provider when the account opted out', async () => {
    // A deliberate non-send must not become a retried failure: retrying would
    // overrule the account's own preference.
    const { default: prisma } = await import('../core/config/prisma.js');
    prisma.user.findUnique.mockResolvedValue({
      emailPreferences: { mfa_reminder: false },
    });

    await expect(processor(reminderJob())).resolves.toBeUndefined();

    expect(sendMail).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
