import crypto from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { MfaChallengeStore } from '../../../core/security/mfa-challenge-store.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { EmailService } from '../../../core/utils/email.service.js';

// WebAuthn Relying Party config. RP_ID must equal the registrable domain the
// app is served from (env-driven — a hardcoded placeholder made passkeys
// silently unusable in production).
const RP_ID =
  process.env.WEBAUTHN_RP_ID ||
  (config.env === 'production' ? '' : 'localhost');
const ORIGIN =
  process.env.WEBAUTHN_ORIGIN ||
  (config.env === 'production' ? `https://${RP_ID}` : `http://localhost:3000`);

if (!RP_ID) {
  throw new Error(
    'WEBAUTHN_RP_ID is required in production (registrable domain, e.g. example.com)',
  );
}

export class PasskeyService {
  /**
   * Single-use record of every challenge this service has issued.
   *
   * A WebAuthn challenge is only a nonce; on its own it proves nothing about
   * freshness once the ceremony is over. Keeping it here makes one-time use a
   * **server-side** property instead of relying on the caller deleting a cookie:
   * the verify step consumes the entry, so a replayed `(challenge + assertion)`
   * pair finds nothing to consume even when the authenticator reports
   * `counter: 0` and the library's counter check is therefore inert.
   *
   * Reuses the MFA challenge store — same modes, same TTL, same fail-closed Redis
   * policy — under its own namespace.
   *
   * Built lazily on purpose: `MfaChallengeStore.create()` throws when Redis is
   * enabled but unreachable, and that must fail a ceremony (503) rather than the
   * import of this module — a module-level throw would take the process down on
   * boot. The setter lets a test inject a memory store, as `AuthService.mfaChallenges`
   * already does.
   */
  static #challengeStore = null;

  static get challenges() {
    if (!PasskeyService.#challengeStore) {
      PasskeyService.#challengeStore = MfaChallengeStore.create({
        namespace: 'webauthn',
        unavailableMessage:
          'Passkey sign-in is temporarily unavailable. Please try again shortly.',
      });
    }
    return PasskeyService.#challengeStore;
  }

  static set challenges(store) {
    PasskeyService.#challengeStore = store;
  }

  /**
   * The store scope for a login ceremony.
   *
   * Hashed twice over, for two separate reasons:
   * - the email so the address never appears in a Redis key;
   * - the challenge so **each ceremony owns a slot of its own**. Keying on the
   *   email alone gave one pending slot per address, which meant any caller who
   *   knew an address could overwrite the challenge a legitimate sign-in was
   *   waiting on (`POST /passkeys/login/options` is pre-auth). With the challenge
   *   in the key that call writes a different entry instead, so the victim's
   *   ceremony is untouched and both can be consumed independently.
   */
  static challengeScopeForLogin(email, challenge) {
    const normalized = String(email || '')
      .trim()
      .toLowerCase();
    const emailHash = crypto
      .createHash('sha256')
      .update(normalized)
      .digest('hex');
    const challengeHash = crypto
      .createHash('sha256')
      .update(String(challenge ?? ''))
      .digest('hex');
    return `login:${emailHash}:${challengeHash}`;
  }

  /** The store scope for a registration ceremony, which is authenticated. */
  static challengeScopeForRegistration(userId) {
    return `reg:${userId}`;
  }

  /**
   * Generates registration options for the browser.
   */
  static async generateRegistrationOptions(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { authenticators: true },
    });

    if (!user) throw new Error('User not found');

    const options = await generateRegistrationOptions({
      rpName: 'Topos',
      rpID: RP_ID,
      userID: Buffer.from(user.id),
      userName: user.email,
      userDisplayName: user.name || user.email,
      // `attestationType: 'none'` — a recorded decision, not an oversight. The
      // ceremony proves the authenticator holds the private key; it does not prove
      // which vendor built it. Verifying that would need `'direct'` plus a
      // trusted-root policy (FIDO MDS, or an AAGUID allowlist) — an operational and
      // privacy decision this project has not made, and one that answers a question
      // ("was this a sanctioned device?") the platform does not ask.
      //
      // What is kept instead is the library's own parsed metadata, stored with the
      // credential below: `deviceType` and `backedUp`, so a passkey can still be
      // described as single-device or synced without trusting a vendor statement.
      attestationType: 'none',
      excludeCredentials: user.authenticators.map((auth) => ({
        id: auth.credentialID,
        type: 'public-key',
        transports: auth.transports,
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
        authenticatorAttachment: 'platform', // Fast login (FaceID/TouchID)
      },
    });

    // The challenge is a bearer nonce, so the server has to remember that it
    // issued this one before it can be spent exactly once.
    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForRegistration(userId),
      options.challenge,
    );

    return options;
  }

  /**
   * Verifies the registration response and saves the authenticator.
   */
  static async verifyRegistrationResponse(userId, currentChallenge, response) {
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: currentChallenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        // `preferred` let an authenticator return UV=0, so possession of an
        // unlocked device was enough. The ceremony now requires the device to
        // verify the person (biometric or PIN), and the library refuses an
        // assertion whose `uv` flag is unset.
        requireUserVerification: true,
      });
    } catch (error) {
      // The device could not verify the person. The library raises this before it
      // checks the signature, and it is the ceremony failing — not the server — so
      // it must not surface as a 500. Any other throw keeps its own status.
      if (/user verification/i.test(String(error?.message))) {
        throw new BadRequestError(
          'Your device could not verify you. Try again and complete the device check.',
        );
      }
      throw error;
    }

    if (verification.verified && verification.registrationInfo) {
      // Consumed only after the signature check succeeds, so a botched
      // authenticator interaction does not burn the challenge; a successful one
      // is spent exactly once, however many times the request is replayed.
      const fresh = await PasskeyService.challenges.consume(
        PasskeyService.challengeScopeForRegistration(userId),
        currentChallenge,
      );
      if (!fresh) throw new Error('Registration verification failed');

      const { credential, credentialDeviceType, credentialBackedUp } =
        verification.registrationInfo;

      await prisma.authenticator.create({
        data: {
          userId,
          credentialID: credential.id,
          publicKey: Buffer.from(credential.publicKey),
          counter: credential.counter,
          deviceType: credentialDeviceType,
          backedUp: credentialBackedUp,
          transports: credential.transports || [],
        },
      });

      await prisma.user.update({
        where: { id: userId },
        data: { mfaRecoveryPending: false },
      });

      await AuditService.log({
        userId,
        action: AuditAction.MANAGE_PASSKEY,
        details: { action: 'register', credentialID: credential.id },
      });

      await PasskeyService.sendSecurityEmail(userId, 'added');

      return { success: true };
    }

    throw new Error('Registration verification failed');
  }

  /**
   * Generates authentication options for login.
   */
  static async generateAuthenticationOptions(email) {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { authenticators: true },
    });

    if (!user) {
      // Return a valid-looking challenge so this endpoint does not disclose
      // whether an email is registered. Verification will fail generically. The
      // challenge is still recorded, so the unknown-email ceremony is bounded by
      // the same one-time rule as a real one.
      const decoy = await generateAuthenticationOptions({
        rpID: RP_ID,
        allowCredentials: [],
        userVerification: 'required',
      });
      await PasskeyService.challenges.adopt(
        PasskeyService.challengeScopeForLogin(email, decoy.challenge),
        decoy.challenge,
      );
      return decoy;
    }

    const options = await generateAuthenticationOptions({
      rpID: RP_ID,
      allowCredentials: user.authenticators.map((auth) => ({
        id: auth.credentialID,
        type: 'public-key',
        transports: auth.transports,
      })),
      userVerification: 'required',
    });

    await PasskeyService.challenges.adopt(
      PasskeyService.challengeScopeForLogin(email, options.challenge),
      options.challenge,
    );

    return options;
  }

  /**
   * Verifies the authentication response.
   */
  static async verifyAuthenticationResponse(email, currentChallenge, response) {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { authenticators: true },
    });

    if (!user) throw new UnauthorizedError('Invalid passkey credentials');

    const authenticator = user.authenticators.find(
      (auth) => auth.credentialID === response.id,
    );
    if (!authenticator)
      throw new UnauthorizedError('Invalid passkey credentials');

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: currentChallenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        // See `verifyRegistrationResponse`: UV=0 is refused rather than accepted.
        requireUserVerification: true,
        credential: {
          id: authenticator.credentialID,
          publicKey: authenticator.publicKey,
          counter: Number(authenticator.counter),
          transports: authenticator.transports,
        },
      });
    } catch (error) {
      // A device that could not verify the person did not authenticate. Reporting
      // it as a server error sent Sentry a 500 for an ordinary failed sign-in.
      if (/user verification/i.test(String(error?.message))) {
        throw new UnauthorizedError(
          'Your device did not verify you. Try again and complete the device check.',
        );
      }
      throw error;
    }

    if (verification.verified) {
      // Server-side one-time use: without this the only barrier to a replayed
      // assertion would be the caller deleting its cookie, and the library's
      // counter check is skipped entirely for authenticators that report 0.
      const fresh = await PasskeyService.challenges.consume(
        PasskeyService.challengeScopeForLogin(email, currentChallenge),
        currentChallenge,
      );
      if (!fresh) throw new UnauthorizedError('Invalid passkey credentials');

      // Update counter
      await prisma.authenticator.update({
        where: { id: authenticator.id },
        data: {
          counter: verification.authenticationInfo.newCounter,
          lastUsedAt: new Date(),
        },
      });

      return { success: true, user };
    }

    throw new UnauthorizedError('Invalid passkey credentials');
  }

  /**
   * Lists all passkeys for a user.
   */
  static async listByUser(userId) {
    return await prisma.authenticator.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Deletes a passkey.
   */
  static async delete(userId, id) {
    // `userId` stays in the criterion so the delete can never reach another
    // user's passkey, exactly as the v7 compound `where` did.
    const deleted = await prisma.authenticator.delete({
      where: { id, userId },
    });

    await AuditService.log({
      userId,
      action: AuditAction.MANAGE_PASSKEY,
      details: { action: 'delete', credentialID: deleted.credentialID },
    });

    await PasskeyService.sendSecurityEmail(userId, 'removed');

    return deleted;
  }

  static async sendSecurityEmail(userId, action) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (user?.email) {
        await EmailService.sendPasskeyAlert(user.email, action, userId);
      }
    } catch (error) {
      console.error('[PasskeyService] Failed to send security email:', error);
    }
  }
}
