import crypto from 'node:crypto';
import prisma from '../config/prisma.js';

export class TokenService {
  /**
   * Generates a random secure token. The raw value is only ever delivered to
   * the user through the intended channel (email link / test-only issuance
   * route); only its SHA-256 hash is ever persisted.
   */
  static generateRandomToken(bytes = 32) {
    return crypto.randomBytes(bytes).toString('hex');
  }

  /**
   * SHA-256 hash used for at-rest token storage (matches refresh-token and
   * MFA recovery-token conventions).
   */
  static hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Creates a verification token for a user.
   * Stores only the SHA-256 hash; returns the raw token for link construction.
   */
  static async createVerificationToken(userId, tx) {
    const client = tx || prisma;
    const token = TokenService.generateRandomToken();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await client.verificationToken.create({
      data: {
        userId,
        token: TokenService.hashToken(token),
        expiresAt,
        // Stated rather than left to the column default: the email-verification
        // reader filters on this exact value, so the flow a token belongs to is
        // fixed where the token is minted.
        action: 'GENERAL',
      },
    });
    return { token };
  }

  /**
   * The suspension-appeal token family.
   *
   * Two values travel through this flow and they are deliberately different
   * things:
   *
   * - `SUSPENSION_APPEAL` — the long-lived value in the e-mailed link. Proves
   *   the holder can read the suspended account's mailbox. It is *not* a
   *   credential: possessing it grants nothing until it is exchanged.
   * - `SUSPENSION_APPEAL_GRANT` — the short-lived value the exchange mints. It
   *   is what the browser carries, and all it can do is render one page.
   *
   * Neither is an access or refresh token, and neither is `GENERAL` or
   * `MFA_RECOVERY`: `action` is load-bearing here exactly as it is for email
   * verification (`auth.service.js` explains why a shared action would let one
   * flow satisfy another). `VerificationToken.action` is a plain `String`, so
   * these two values need no migration.
   */
  static SUSPENSION_APPEAL = 'SUSPENSION_APPEAL';
  static SUSPENSION_APPEAL_GRANT = 'SUSPENSION_APPEAL_GRANT';

  /**
   * Seven days. Long enough that a suspended teacher who reads mail on Monday
   * can still appeal the following weekend, short enough that a link found in
   * an old mailbox is not a standing way into the appeal page.
   */
  static SUSPENSION_APPEAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  /**
   * Fifteen minutes. The grant exists to carry one browser from the
   * confirmation POST to the rendered page, not to keep a session.
   */
  static SUSPENSION_APPEAL_GRANT_TTL_MS = 15 * 60 * 1000;

  /**
   * Issues the appeal token for a suspended account, invalidating any earlier
   * one.
   *
   * Revoking first is what makes re-suspension safe: a second suspension must
   * not leave the first suspension's link usable, or an account suspended twice
   * would have two live ways in and the older one would outlive the decision
   * that produced it.
   *
   * @param {string} userId
   * @param {object} [tx] a Prisma transaction client, for the suspension write.
   * @returns {Promise<{token: string, expiresAt: Date}>} the raw token, for the link only
   */
  static async createSuspensionAppealToken(userId, tx) {
    const client = tx || prisma;
    const token = TokenService.generateRandomToken();
    const expiresAt = new Date(
      Date.now() + TokenService.SUSPENSION_APPEAL_TTL_MS,
    );

    // Drop this account's previous appeal links and grants together: a grant is
    // downstream of a token, so reviving the account must not leave either
    // behind.
    await TokenService.revokeSuspensionAppealTokens(userId, client);

    await client.verificationToken.create({
      data: {
        userId,
        token: TokenService.hashToken(token),
        expiresAt,
        action: TokenService.SUSPENSION_APPEAL,
      },
    });

    return { token, expiresAt };
  }

  /**
   * Removes an account's live appeal tokens and grants.
   *
   * Called on a new suspension (through `createSuspensionAppealToken`) and on
   * reactivation. Deleting rather than flagging matches how every other token in
   * this service is invalidated, and the table has no `usedAt` column to flag.
   */
  static async revokeSuspensionAppealTokens(userId, tx) {
    const client = tx || prisma;
    const { count } = await client.verificationToken.deleteMany({
      where: {
        userId,
        action: {
          in: [
            TokenService.SUSPENSION_APPEAL,
            TokenService.SUSPENSION_APPEAL_GRANT,
          ],
        },
      },
    });
    return count;
  }

  /**
   * Consumes an appeal token **atomically**, returning the account it belonged
   * to, or `null`.
   *
   * `deleteMany` plus an exact `count === 1` check is the whole concurrency
   * story: two simultaneous confirmations both see the row in a `findFirst`, but
   * only one `DELETE` can match it, so only one request is handed the account.
   * A read-then-delete would let both through.
   *
   * The expiry predicate sits in the `WHERE` clause rather than in JavaScript,
   * so the row cannot expire between the check and the removal.
   */
  static async consumeSuspensionAppealToken(rawToken, tx) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null;

    const client = tx || prisma;
    const tokenHash = TokenService.hashToken(rawToken);
    const now = new Date();

    // Read first only to learn *whose* token this is; the row is removed below
    // and `deleteMany` reports no fields. This read is not the gate.
    const row = await client.verificationToken.findFirst({
      where: {
        token: tokenHash,
        action: TokenService.SUSPENSION_APPEAL,
        expiresAt: { gt: now },
      },
      select: { userId: true },
    });
    if (!row) return null;

    // The gate. Two simultaneous confirmations both reach the read above, but
    // only one DELETE can match this exact row, so exactly one caller sees
    // `count === 1` and is handed the account. A read-then-delete without this
    // check would let both through.
    const { count } = await client.verificationToken.deleteMany({
      where: {
        token: tokenHash,
        action: TokenService.SUSPENSION_APPEAL,
        expiresAt: { gt: now },
      },
    });
    if (count !== 1) return null;

    return { userId: row.userId };
  }

  /**
   * Finds the account an appeal token belongs to **without** consuming it.
   *
   * Used only by the interstitial, which must not spend the token: mail
   * scanners and link previewers fetch the e-mailed URL, and a GET that consumed
   * it would burn the link before the person ever clicked.
   */
  static async findSuspensionAppealToken(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null;

    const row = await prisma.verificationToken.findFirst({
      where: {
        token: TokenService.hashToken(rawToken),
        action: TokenService.SUSPENSION_APPEAL,
        expiresAt: { gt: new Date() },
      },
      select: { userId: true },
    });
    return row || null;
  }

  /**
   * Mints the short-lived grant a confirmed appeal page runs on.
   *
   * Stored hashed like everything else, so a database read cannot be replayed as
   * a browser.
   */
  static async createSuspensionAppealGrant(userId, tx) {
    const client = tx || prisma;
    const token = TokenService.generateRandomToken();
    const expiresAt = new Date(
      Date.now() + TokenService.SUSPENSION_APPEAL_GRANT_TTL_MS,
    );

    await client.verificationToken.create({
      data: {
        userId,
        token: TokenService.hashToken(token),
        expiresAt,
        action: TokenService.SUSPENSION_APPEAL_GRANT,
      },
    });

    return { token, expiresAt };
  }

  /**
   * Resolves a grant to its account, or `null` when it is unknown or expired.
   *
   * Returning the `userId` rather than a boolean keeps the "is this account
   * still suspended?" question at the caller, where the account is loaded
   * anyway — a grant must never outlive the suspension it was issued for.
   */
  static async findSuspensionAppealGrant(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) return null;

    const row = await prisma.verificationToken.findFirst({
      where: {
        token: TokenService.hashToken(rawToken),
        action: TokenService.SUSPENSION_APPEAL_GRANT,
        expiresAt: { gt: new Date() },
      },
      select: { userId: true },
    });
    return row || null;
  }

  /**
   * Creates a password reset token for a user.
   * Stores only the SHA-256 hash; returns the raw token for link construction.
   */
  static async createPasswordResetToken(email, tx) {
    const client = tx || prisma;
    const token = TokenService.generateRandomToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await client.passwordResetToken.create({
      data: { email, token: TokenService.hashToken(token), expiresAt },
    });
    return { token };
  }
}
