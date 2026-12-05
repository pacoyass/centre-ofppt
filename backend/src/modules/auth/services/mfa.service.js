import crypto from 'node:crypto';
import * as argon2 from 'argon2';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import { logger } from '../../../core/utils/logger.js';
import { sendEmail } from '../../../utils/mailer.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function deriveKey(keyStr) {
  if (!keyStr || keyStr.length < 32) {
    throw new Error(
      'Encryption key must be at least 32 characters for AES-256',
    );
  }
  return Buffer.from(keyStr.padEnd(32, 'x').slice(0, 32));
}

function getEncryptionKey(version) {
  const keys = config.mfaEncryptionKeys;
  const keyStr = keys[version];
  if (!keyStr) {
    throw new Error(`No encryption key found for version ${version}`);
  }
  return deriveKey(keyStr);
}

function getActiveKeyVersion() {
  return config.mfaActiveKeyVersion;
}

export function encryptSecret(plaintext) {
  const version = getActiveKeyVersion();
  const key = getEncryptionKey(version);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const authTag = cipher.getAuthTag().toString('hex');
  return `v${version}:${iv.toString('hex')}:${authTag}:${encrypted}`;
}

export function decryptSecret(encrypted) {
  const parts = encrypted.split(':');
  let version;
  let ivHex;
  let authTagHex;
  let ciphertext;

  if (parts.length === 4 && parts[0].startsWith('v')) {
    version = parseInt(parts[0].slice(1), 10);
    ivHex = parts[1];
    authTagHex = parts[2];
    ciphertext = parts[3];
  } else if (parts.length === 3) {
    version = null;
    ivHex = parts[0];
    authTagHex = parts[1];
    ciphertext = parts[2];
  } else {
    throw new Error('Invalid encrypted secret format');
  }

  let key;
  if (version) {
    try {
      key = getEncryptionKey(version);
    } catch {
      key = deriveKey(config.mfaEncryptionKey);
    }
  } else {
    key = deriveKey(config.mfaEncryptionKey);
  }

  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return decrypted;
}

export class MfaService {
  /**
   * Generates a new TOTP secret for a user.
   */
  static generateSecret(email) {
    const secret = generateSecret();
    const otpauth = generateURI({
      label: email,
      issuer: 'Topos',
      secret,
    });
    return { secret, otpauth };
  }

  /**
   * Generates a QR code data URL for the given otpauth URI.
   */
  static async generateQRCode(otpauth) {
    try {
      return await QRCode.toDataURL(otpauth);
    } catch (err) {
      logger.error('QR Code generation failed', { error: err });
      throw new Error('Could not generate QR code');
    }
  }

  /**
   * Verifies a TOTP token against a secret.
   */
  static verifyToken(token, secret) {
    try {
      return verifySync({ token, secret }).valid === true;
    } catch (_err) {
      return false;
    }
  }

  /**
   * Generates a set of recovery codes.
   */
  static generateRecoveryCodes(count = 10) {
    const codes = [];
    for (let i = 0; i < count; i++) {
      codes.push(crypto.randomBytes(4).toString('hex').toUpperCase());
    }
    return codes;
  }

  /**
   * Hashes recovery codes for storage.
   */
  static async hashCodes(codes) {
    const hashed = [];
    for (const code of codes) {
      hashed.push(await argon2.hash(code));
    }
    return hashed;
  }

  /**
   * Generates a 32-byte secure token, saves the hash to VerificationToken, and emails the magic link.
   */
  static async requestEmailRecovery(user, req) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');

    // Clear this user's previous recovery tokens only. `verification_token`
    // also carries the email-verification tokens (`GENERAL`), so an unscoped
    // `deleteMany({ userId })` would silently destroy a verification link the
    // account holder is still waiting to use.
    await prisma.verificationToken.deleteMany({
      where: { userId: user.id, action: 'MFA_RECOVERY' },
    });

    // Save new token (expires in 10 mins)
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await prisma.verificationToken.create({
      data: {
        userId: user.id,
        token: hashedToken,
        action: 'MFA_RECOVERY',
        expiresAt,
      },
    });

    // Determine the frontend base URL to construct the magic link
    const magicLink = `${config.appUrl}/mfa-reset?token=${encodeURIComponent(rawToken)}&id=${encodeURIComponent(user.id)}`;

    // Gather request info for the security email
    const ip = escapeHtml(
      req?.ip || req?.headers?.['x-forwarded-for'] || 'Unknown IP',
    );
    const userAgent = escapeHtml(
      req?.headers?.['user-agent'] || 'Unknown Device',
    );

    // Send email
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
        <h2>Nexus Validation Protocol: MFA Recovery</h2>
        <p>A request was made to recover access to your account from the following device:</p>
        <ul>
          <li><strong>IP Address:</strong> ${ip}</li>
          <li><strong>Browser/Device:</strong> ${userAgent}</li>
        </ul>
        <p>Click the secure link below to verify your identity and disable your current MFA settings. You will be required to reconfigure your authenticators upon login.</p>
        <div style="text-align: center; margin: 30px 0;">
           <a href="${magicLink}" style="background: #10b981; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold;">Verify Identity & Reset MFA</a>
        </div>
        <p>This link will expire in 10 minutes.</p>
        <p style="font-size: 12px; color: #999;">If you did not request this, please secure your account immediately and ignore this email.</p>
      </div>
    `;

    await sendEmail({
      to: user.email,
      subject: 'Nexus CMS - MFA Recovery Request',
      html,
    });

    return { success: true, message: 'Recovery email sent.' };
  }

  /**
   * Verifies the recovery token securely using constant time comparison.
   */
  static async verifyEmailRecovery(userId, rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return false;

    // Only recovery tokens are candidates. The table is shared with the
    // email-verification tokens, and both are opaque SHA-256 hashes, so an
    // unfiltered read would let a verification link pass an MFA recovery
    // challenge - and disable the account's second factor.
    const tokens = await prisma.verificationToken.findMany({
      where: {
        userId,
        action: 'MFA_RECOVERY',
        expiresAt: { gt: new Date() },
      },
    });

    if (tokens.length === 0) return false;

    const hashedToken = crypto
      .createHash('sha256')
      .update(rawToken)
      .digest('hex');
    const bufferIncoming = Buffer.from(hashedToken);

    let isValid = false;
    let matchedTokenId = null;

    for (const record of tokens) {
      const bufferRecord = Buffer.from(record.token);
      // Ensure buffers are the same length before timingSafeEqual to prevent errors
      if (bufferIncoming.length === bufferRecord.length) {
        if (crypto.timingSafeEqual(bufferIncoming, bufferRecord)) {
          isValid = true;
          matchedTokenId = record.id;
          break;
        }
      }
    }

    if (isValid && matchedTokenId) {
      // Invalidate this flow's tokens after successful verification. Scoped to
      // `MFA_RECOVERY`: the account's email-verification token belongs to a
      // different flow and this one has no authority over it.
      await prisma.verificationToken.deleteMany({
        where: { userId, action: 'MFA_RECOVERY' },
      });

      // Erase all existing sessions to enforce a strict zero-trust login jump
      await prisma.refreshToken.deleteMany({ where: { userId } });
      // Set the recovery pending flag so the user is forced to reconfigure
      await prisma.user.update({
        where: { id: userId },
        data: { mfaRecoveryPending: true },
      });

      return true;
    }

    return false;
  }
}
