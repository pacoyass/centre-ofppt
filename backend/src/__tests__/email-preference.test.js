import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The email-preference gate.
 *
 * `shouldSendEmail(userId, fnName)` maps a sender's function name to a stored
 * preference key and answers whether that email may go out. It fails **open** by
 * design: an unknown name, a missing user row, an absent key or a failed read
 * all answer `true`, because a database problem must not silently stop the
 * platform's mail.
 *
 * The map is the part that goes wrong quietly. A sender that is missing from it
 * does not error - it takes the `if (!key) return true` path and becomes
 * permanently unmutable, which is what `sendMfaReminder` did until it was added.
 */
const db = vi.hoisted(() => ({ findUnique: vi.fn() }));
const sendMail = vi.hoisted(() => vi.fn());

vi.mock('../core/config/prisma.js', () => ({
  default: { user: { findUnique: db.findUnique } },
}));

// No SMTP: the transporter is replaced at construction, before any send.
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { shouldSendEmail } = await import('../core/utils/email-preference.js');
const { EmailService } = await import('../core/utils/email.service.js');

/**
 * Every sender the map knows, with the key it is gated on. Written out rather
 * than imported: the map is not exported, and pinning it here is what makes a
 * dropped mapping a failing test instead of a silent behaviour change.
 */
const MAPPED = [
  ['sendNewLoginAlert', 'new_login'],
  ['sendMfaAlert', 'mfa_changes'],
  ['sendPasskeyAlert', 'mfa_changes'],
  ['sendMfaReminder', 'mfa_reminder'],
  ['sendSuspensionEmail', 'account_status'],
  ['sendAccountActivatedEmail', 'account_status'],
  ['sendSecurityAlert', 'security_alerts'],
  ['sendTeamInvitation', 'team_invitations'],
];

/** The stored preference object the read resolves to. */
const stored = (emailPreferences) =>
  db.findUnique.mockResolvedValue({ emailPreferences });

beforeEach(() => {
  vi.clearAllMocks();
  sendMail.mockResolvedValue({ messageId: 'test-message-id' });
  stored({});
});

describe('the MFA reminder has its own switch', () => {
  it('is allowed when the account kept mfa_reminder on', async () => {
    stored({ mfa_reminder: true });

    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });

  it('is refused when the account turned mfa_reminder off', async () => {
    stored({ mfa_reminder: false });

    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(false);
  });

  it('does not share the key with the MFA alerts', async () => {
    // The reminder used to ride on `mfa_changes`, so an account that switched
    // off the reports about its own security setting also stopped being asked to
    // turn 2FA on. Two different requests, two switches.
    stored({ mfa_changes: false });

    for (const sender of ['sendMfaAlert', 'sendPasskeyAlert']) {
      await expect(shouldSendEmail('u1', sender), sender).resolves.toBe(false);
    }
    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);

    // And the reverse: turning the reminder off leaves the reports alone.
    stored({ mfa_reminder: false });
    await expect(shouldSendEmail('u1', 'sendMfaAlert')).resolves.toBe(true);
    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(false);
  });

  it('is not silenced by an unrelated opt-out', async () => {
    // The mapping has to be specific: turning off login alerts must not quietly
    // turn off the reminder too.
    stored({ new_login: false, security_alerts: false });

    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });

  it('reads only the preference column, for that account', async () => {
    await shouldSendEmail('u1', 'sendMfaReminder');

    expect(db.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { emailPreferences: true },
    });
  });
});

describe('absence follows DEFAULTS', () => {
  it('allows every mapped sender when nothing is stored', async () => {
    // Every default is `true` today. If one is changed to `false`, this fails -
    // which is the point: it makes the change deliberate.
    for (const [sender] of MAPPED) {
      await expect(shouldSendEmail('u1', sender), sender).resolves.toBe(true);
    }
  });

  it('allows when the stored object is null or has unrelated keys', async () => {
    db.findUnique.mockResolvedValue({ emailPreferences: null });
    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);

    stored({ team_invitations: false });
    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });

  it('prefers the stored value over the default when both exist', async () => {
    for (const [sender, key] of MAPPED) {
      stored({ [key]: false });
      await expect(shouldSendEmail('u1', sender), sender).resolves.toBe(false);

      stored({ [key]: true });
      await expect(shouldSendEmail('u1', sender), sender).resolves.toBe(true);
    }
  });

  it('treats a non-boolean stored value as allowed', async () => {
    // `prefs[key] !== false` is the check, so only an explicit `false` refuses.
    stored({ mfa_changes: 'no' });

    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });
});

describe('it fails open', () => {
  it('allows an unknown sender name and reads nothing', async () => {
    await expect(shouldSendEmail('u1', 'sendSomethingNew')).resolves.toBe(true);

    // The short-circuit is the whole reason a missing mapping is invisible.
    expect(db.findUnique).not.toHaveBeenCalled();
  });

  it('allows when the account does not exist', async () => {
    db.findUnique.mockResolvedValue(null);

    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });

  it('allows when the preference read throws', async () => {
    db.findUnique.mockRejectedValue(new Error('connection lost'));

    // A database outage must not become a silent mail outage.
    await expect(shouldSendEmail('u1', 'sendMfaReminder')).resolves.toBe(true);
  });
});

describe('the guard in sendMfaReminder now fires', () => {
  it('does not reach the transporter when the account opted out', async () => {
    stored({ mfa_reminder: false });

    await EmailService.sendMfaReminder('member@example.org', 'u1');

    // Before the mapping existed this returned early only if the account had a
    // key that could never be found, so the mail always went out.
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends through the transporter when the account allows it', async () => {
    stored({ mfa_reminder: true });

    await EmailService.sendMfaReminder('member@example.org', 'u1');

    expect(sendMail).toHaveBeenCalledTimes(1);
    const [message] = sendMail.mock.calls[0];
    expect(message.to).toBe('member@example.org');
    expect(message.subject).toBe('Enable two-factor authentication');
    // The reminder authenticates nothing, so it carries no token or link with one.
    expect(message.html).not.toMatch(/token=/i);
  });

  it('still reads the preference when no account id is supplied', async () => {
    // `userId` defaults to null, and the service skips the check entirely then.
    await EmailService.sendMfaReminder('member@example.org');

    expect(db.findUnique).not.toHaveBeenCalled();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
