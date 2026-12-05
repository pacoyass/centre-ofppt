import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The failure contract of a send.
 *
 * `EmailService.sendEmail` used to catch the provider's error, log it and
 * resolve `false`. The notification worker awaits those methods inside its own
 * `try`, so a swallowed error left the job looking successful: the failed-job
 * handler never fired, the `attempts: 3` policy set on every queued job never
 * retried, and the operator had already been told "queued for delivery". The
 * job record said completed while nothing had been delivered.
 *
 * `sendEmail` now throws, which is what makes the retry real. The other half is
 * `bestEffort`: the call sites on authentication paths use it so an
 * undeliverable alert still cannot fail a login. What the worker does with the
 * throw is covered by `notification-worker-retry.test.js`.
 */
const sendMail = vi.hoisted(() => vi.fn());

vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

vi.mock('../core/config/prisma.js', () => ({
  default: { user: { findUnique: vi.fn() } },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { EmailService } = await import('../core/utils/email.service.js');
const { logger } = await import('../core/utils/logger.js');

beforeEach(() => {
  vi.clearAllMocks();
  sendMail.mockResolvedValue({ messageId: '<id@example.test>' });
});

describe('sendEmail reports a refusal by throwing', () => {
  it('resolves true when the provider accepts the message', async () => {
    await expect(
      EmailService.sendEmail('to@example.test', 'Subject', '<p>body</p>'),
    ).resolves.toBe(true);
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Email sent to to@example.test'),
    );
  });

  it('rejects with the provider error rather than resolving false', async () => {
    const refusal = new Error('550 5.7.1 From address not owned by user');
    sendMail.mockRejectedValue(refusal);

    // The rejection is what the worker turns into a retry, so it has to carry
    // the provider's own error rather than a replacement of it.
    await expect(
      EmailService.sendEmail('to@example.test', 'Subject', '<p>body</p>'),
    ).rejects.toBe(refusal);

    expect(logger.error).toHaveBeenCalledWith(
      'Email send failed',
      expect.objectContaining({ error: refusal }),
    );
    expect(logger.info).not.toHaveBeenCalled();
  });
});

describe('bestEffort keeps a delivery problem off the request', () => {
  it('resolves false instead of rejecting', async () => {
    const result = await EmailService.bestEffort('test alert', () =>
      Promise.reject(new Error('smtp down')),
    );

    expect(result).toBe(false);
    expect(logger.error).toHaveBeenCalledWith(
      '[Email] test alert could not be sent',
      expect.anything(),
    );
  });

  it('resolves true when the send succeeds', async () => {
    await expect(
      EmailService.bestEffort('test alert', () => Promise.resolve(true)),
    ).resolves.toBe(true);
  });

  it('treats a deliberate skip as success, not as a failure', async () => {
    // A sender whose recipient opted out resolves `undefined` without touching
    // the transporter. Reporting that as `false` would tell an operator the
    // email failed when the account asked for it not to be sent at all.
    await expect(
      EmailService.bestEffort('test alert', () => Promise.resolve(undefined)),
    ).resolves.toBe(true);
  });

  it('is what a sender reaches when the provider refuses it', async () => {
    // End to end through a real sender: the method throws, bestEffort absorbs
    // it, and the caller gets the boolean its branch is written against.
    sendMail.mockRejectedValue(new Error('smtp down'));

    await expect(
      EmailService.bestEffort('mfa reminder', () =>
        EmailService.sendMfaReminder('member@example.test'),
      ),
    ).resolves.toBe(false);

    // And the same sender without the guard propagates, which is what the
    // worker relies on.
    await expect(
      EmailService.sendMfaReminder('member@example.test'),
    ).rejects.toThrow('smtp down');
  });
});
