import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The suspension-appeal credential.
 *
 * Two values exist and they are not interchangeable:
 *
 * - `SUSPENSION_APPEAL` — the value in the e-mailed link. Proves mailbox access.
 * - `SUSPENSION_APPEAL_GRANT` — the short-lived value the exchange mints.
 *
 * `verification_token` already holds two unrelated flows (`GENERAL`,
 * `MFA_RECOVERY`) distinguished only by `action`, so the thing worth proving is
 * that this third and fourth flow cannot be satisfied by, or satisfy, either of
 * the others — and that the exchange is genuinely single-use.
 *
 * The mock applies `where` for real instead of recording calls. A stub that
 * ignored the filter would let every one of these tests pass with or without the
 * implementation, which is the one thing they exist to distinguish.
 */
const db = vi.hoisted(() => {
  const tokens = [];
  const users = new Map();

  const matchAction = (row, action) => {
    if (action === undefined) return true;
    if (typeof action === 'string') return row.action === action;
    if (action && Array.isArray(action.in))
      return action.in.includes(row.action);
    return true;
  };

  const matches = (row, where = {}) => {
    if (where.userId !== undefined && row.userId !== where.userId) return false;
    if (where.token !== undefined && row.token !== where.token) return false;
    if (!matchAction(row, where.action)) return false;
    if (where.expiresAt?.gt && !(row.expiresAt > where.expiresAt.gt))
      return false;
    return true;
  };

  return {
    tokens,
    users,
    verificationToken: {
      // `select` is honoured, not ignored: the service deliberately projects only
      // `userId`, and a mock that returned every column would hide a caller that
      // widened the projection by accident.
      findFirst: async ({ where, select } = {}) => {
        const row = tokens.find((r) => matches(r, where));
        if (!row) return null;
        if (!select) return row;
        return Object.fromEntries(
          Object.keys(select)
            .filter((key) => select[key])
            .map((key) => [key, row[key]]),
        );
      },
      create: async ({ data }) => {
        const row = { id: `vt-${tokens.length + 1}`, ...data };
        tokens.push(row);
        return row;
      },
      deleteMany: async ({ where } = {}) => {
        const kept = tokens.filter((row) => !matches(row, where));
        const count = tokens.length - kept.length;
        tokens.splice(0, tokens.length, ...kept);
        return { count };
      },
    },
    user: {
      findUnique: async ({ where } = {}) => {
        const row = users.get(where.id);
        return row ? { ...row } : null;
      },
      update: async ({ where, data } = {}) => {
        const row = users.get(where.id);
        if (!row) return null;
        Object.assign(row, data);
        return { ...row };
      },
    },
  };
});

const pref = vi.hoisted(() => ({ shouldSendEmail: vi.fn(async () => true) }));

vi.mock('../core/config/prisma.js', () => ({
  default: { verificationToken: db.verificationToken, user: db.user },
}));
vi.mock('../core/utils/email-preference.js', () => ({
  shouldSendEmail: pref.shouldSendEmail,
}));

const { TokenService } = await import('../core/utils/token.service.js');
const { EmailService } = await import('../core/utils/email.service.js');

const USER = 'user-suspended-1';
const OTHER = 'user-active-2';

beforeEach(() => {
  db.tokens.length = 0;
  db.users.clear();
  db.users.set(USER, { id: USER, isActive: false });
  db.users.set(OTHER, { id: OTHER, isActive: true });
  pref.shouldSendEmail.mockReset();
  pref.shouldSendEmail.mockResolvedValue(true);
});

describe('issuing the appeal link', () => {
  it('binds the token to the account and stores only its hash', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);

    expect(db.tokens).toHaveLength(1);
    const [row] = db.tokens;
    expect(row.userId).toBe(USER);
    expect(row.action).toBe('SUSPENSION_APPEAL');
    // The raw value must never be recoverable from storage.
    expect(row.token).not.toBe(token);
    expect(row.token).toBe(TokenService.hashToken(token));
  });

  it('expires the link seven days after it is issued', async () => {
    const before = Date.now();
    const { token } = await TokenService.createSuspensionAppealToken(USER);
    const after = Date.now();

    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    const expiresAt = db.tokens[0].expiresAt.getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(before + sevenDays);
    expect(expiresAt).toBeLessThanOrEqual(after + sevenDays);
    // TTL and token are returned so the caller can build the link.
    expect(typeof token).toBe('string');
  });

  it('revokes the previous link when the account is suspended again', async () => {
    const first = await TokenService.createSuspensionAppealToken(USER);
    const second = await TokenService.createSuspensionAppealToken(USER);

    const live = db.tokens.filter((t) => t.action === 'SUSPENSION_APPEAL');
    expect(live).toHaveLength(1);
    expect(live[0].token).toBe(TokenService.hashToken(second.token));

    // The first link is dead: it can no longer be previewed or exchanged.
    expect(
      await TokenService.findSuspensionAppealToken(first.token),
    ).toBeNull();
    expect(
      await TokenService.consumeSuspensionAppealToken(first.token),
    ).toBeNull();
  });

  it('removes tokens and grants together when the account is reactivated', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);
    const grant = await TokenService.createSuspensionAppealGrant(USER);
    expect(db.tokens.length).toBeGreaterThanOrEqual(2);

    const removed = await TokenService.revokeSuspensionAppealTokens(USER);
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(db.tokens.filter((t) => t.userId === USER)).toHaveLength(0);

    expect(await TokenService.findSuspensionAppealToken(token)).toBeNull();
    expect(
      await TokenService.findSuspensionAppealGrant(grant.token),
    ).toBeNull();
  });

  it('revokes only the suspended account, never a sibling', async () => {
    await TokenService.createSuspensionAppealToken(USER);
    await TokenService.createSuspensionAppealToken(OTHER);

    await TokenService.revokeSuspensionAppealTokens(USER);

    expect(db.tokens.filter((t) => t.userId === OTHER)).toHaveLength(1);
  });
});

describe('a token belongs to exactly one flow', () => {
  it.each([
    'GENERAL',
    'MFA_RECOVERY',
    'SUSPENSION_APPEAL_GRANT',
  ])('is not satisfied by a %s token', async (action) => {
    const raw = 'raw-from-another-flow';
    await db.verificationToken.create({
      data: {
        userId: USER,
        token: TokenService.hashToken(raw),
        expiresAt: new Date(Date.now() + 60_000),
        action,
      },
    });

    expect(await TokenService.findSuspensionAppealToken(raw)).toBeNull();
    expect(await TokenService.consumeSuspensionAppealToken(raw)).toBeNull();
    // The foreign row is untouched: rejecting it must not consume it either.
    expect(db.tokens).toHaveLength(1);
  });

  it('does not let an appeal token be exchanged as a grant', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);
    expect(await TokenService.findSuspensionAppealGrant(token)).toBeNull();
  });
});

describe('previewing the e-mailed link', () => {
  it('does not consume the token', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);

    // A mail scanner fetches the URL; this is the call the interstitial makes.
    expect(await TokenService.findSuspensionAppealToken(token)).toEqual({
      userId: USER,
    });
    // Still there, so the person who actually clicks still has a working link.
    expect(await TokenService.findSuspensionAppealToken(token)).toEqual({
      userId: USER,
    });
    expect(await TokenService.consumeSuspensionAppealToken(token)).toEqual({
      userId: USER,
    });
  });

  it('reports nothing for an expired token', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);
    db.tokens[0].expiresAt = new Date(Date.now() - 1000);

    expect(await TokenService.findSuspensionAppealToken(token)).toBeNull();
    expect(await TokenService.consumeSuspensionAppealToken(token)).toBeNull();
  });
});

describe('exchanging the token for a grant', () => {
  it('consumes it exactly once', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);

    expect(await TokenService.consumeSuspensionAppealToken(token)).toEqual({
      userId: USER,
    });
    expect(await TokenService.consumeSuspensionAppealToken(token)).toBeNull();
  });

  it('lets exactly one of two simultaneous confirmations through', async () => {
    const { token } = await TokenService.createSuspensionAppealToken(USER);

    const results = await Promise.all([
      TokenService.consumeSuspensionAppealToken(token),
      TokenService.consumeSuspensionAppealToken(token),
    ]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(
      db.tokens.filter((t) => t.action === 'SUSPENSION_APPEAL'),
    ).toHaveLength(0);
  });

  it('rejects an empty or non-string token', async () => {
    expect(await TokenService.consumeSuspensionAppealToken('')).toBeNull();
    expect(
      await TokenService.consumeSuspensionAppealToken(undefined),
    ).toBeNull();
    expect(await TokenService.findSuspensionAppealToken(null)).toBeNull();
  });
});

describe('the grant', () => {
  it('is stored hashed and expires in fifteen minutes', async () => {
    const before = Date.now();
    const { token } = await TokenService.createSuspensionAppealGrant(USER);
    const after = Date.now();

    expect(db.tokens).toHaveLength(1);
    const [row] = db.tokens;
    expect(row.action).toBe('SUSPENSION_APPEAL_GRANT');
    expect(row.token).toBe(TokenService.hashToken(token));
    expect(row.token).not.toBe(token);

    const fifteenMinutes = 15 * 60 * 1000;
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + fifteenMinutes,
    );
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(after + fifteenMinutes);
  });

  it('resolves to its account while live and to nothing once expired', async () => {
    const { token } = await TokenService.createSuspensionAppealGrant(USER);
    expect(await TokenService.findSuspensionAppealGrant(token)).toEqual({
      userId: USER,
    });

    db.tokens[0].expiresAt = new Date(Date.now() - 1);
    expect(await TokenService.findSuspensionAppealGrant(token)).toBeNull();
  });

  it('is not consumed by being read, so a reload still renders', async () => {
    const { token } = await TokenService.createSuspensionAppealGrant(USER);
    await TokenService.findSuspensionAppealGrant(token);
    expect(await TokenService.findSuspensionAppealGrant(token)).toEqual({
      userId: USER,
    });
  });
});

describe('the suspension notice is transactional', () => {
  it('is sent even when the account opted out of notifications', async () => {
    pref.shouldSendEmail.mockResolvedValue(false);
    const spy = vi.spyOn(EmailService, 'sendEmail').mockResolvedValue({});

    await EmailService.sendSuspensionEmail(
      'suspended@example.com',
      {
        reason: 'Terms.',
        ipAddress: '1.2.3.4',
        userAgent: 'ua',
        appealUrl: 'https://app.test/appeal?token=abc',
      },
      USER,
    );

    // The one message that carries a suspended account's only route to an
    // appeal is not suppressible by a notification preference.
    expect(pref.shouldSendEmail).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('refuses to send a suspension notice with no appeal link', async () => {
    const spy = vi.spyOn(EmailService, 'sendEmail').mockResolvedValue({});

    await expect(
      EmailService.sendSuspensionEmail(
        'suspended@example.com',
        { reason: 'Terms.', ipAddress: '1.2.3.4', userAgent: 'ua' },
        USER,
      ),
    ).rejects.toThrow(/appealUrl/);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('uses the link it is given rather than rebuilding one', async () => {
    let captured = '';
    const spy = vi
      .spyOn(EmailService, 'sendEmail')
      .mockImplementation(async (_to, _subject, html) => {
        captured = String(html);
        return {};
      });

    const appealUrl = 'https://app.test/appeal?token=per-account-value';
    await EmailService.sendSuspensionEmail(
      'suspended@example.com',
      { reason: 'Terms.', ipAddress: '1.2.3.4', userAgent: 'ua', appealUrl },
      USER,
    );

    expect(captured).toContain(appealUrl);
    spy.mockRestore();
  });

  it('still honours the opt-out for the activation notice', async () => {
    pref.shouldSendEmail.mockResolvedValue(false);
    const spy = vi.spyOn(EmailService, 'sendEmail').mockResolvedValue({});

    await EmailService.sendAccountActivatedEmail(
      'reactivated@example.com',
      { ipAddress: '1.2.3.4', userAgent: 'ua' },
      OTHER,
    );

    // Asymmetric on purpose: this one is a notification, not a credential path.
    expect(pref.shouldSendEmail).toHaveBeenCalledWith(
      OTHER,
      'sendAccountActivatedEmail',
    );
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
