import { OAuth2Client } from 'google-auth-library';
import { config } from '../../../core/config/index.js';
import { UnauthorizedError } from '../../../core/errors/errors.js';
import { logger } from '../../../core/utils/logger.js';

const googleClient = new OAuth2Client(config.auth?.google?.clientId);

export class OAuthService {
  /**
   * Validates a nonce to prevent OAuth replay attacks.
   */
  static validateNonce(nonce) {
    if (!nonce || typeof nonce !== 'string' || nonce.length < 16) {
      throw new UnauthorizedError('Missing or invalid OAuth nonce');
    }
    if (!/^[a-f0-9]+$/.test(nonce)) {
      throw new UnauthorizedError('Invalid OAuth nonce format');
    }
  }

  /**
   * Verifies a Google ID token and returns normalized profile data.
   */
  static async verifyGoogleToken(idToken, nonce) {
    OAuthService.validateNonce(nonce);
    if (!config.auth?.google?.clientId) {
      throw new Error('Google Client ID is not configured');
    }

    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken,
        audience: config.auth.google.clientId,
      });
      payload = ticket.getPayload();
    } catch (error) {
      logger.error('Google verification error', { error });
      throw new UnauthorizedError('Failed to verify Google token');
    }

    if (!payload?.email || !payload.sub) {
      throw new UnauthorizedError('Invalid Google token payload');
    }

    // Manual nonce verification (google-auth-library@10.7.0 ignores the nonce option)
    if (!payload.nonce || payload.nonce !== nonce) {
      throw new UnauthorizedError('OAuth nonce mismatch');
    }

    return {
      email: payload.email,
      name: payload.name || payload.email.split('@')[0],
      provider: 'google',
      providerAccountId: payload.sub,
      picture: payload.picture,
      emailVerified: payload.email_verified,
    };
  }
}
