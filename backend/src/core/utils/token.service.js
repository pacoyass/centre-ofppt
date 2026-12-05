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
