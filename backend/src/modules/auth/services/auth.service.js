import argon2 from 'argon2';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ForbiddenError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { MfaChallengeStore } from '../../../core/security/mfa-challenge-store.js';
import {
  roleAssignmentPermissionsInclude,
  roleContextFromUser,
} from '../../../core/security/roles.js';
import { ActivityLogService } from '../../../core/utils/activity.service.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  comparePassword,
  generateAccessToken,
  generateRefreshToken,
  hashPassword,
  hashToken,
  verifyRefreshToken,
} from '../../../core/utils/auth.js';
import { DeviceService } from '../../../core/utils/device.service.js';
import { EmailService } from '../../../core/utils/email.service.js';
import { GeoService } from '../../../core/utils/geo.service.js';
import { logger } from '../../../core/utils/logger.js';
import { assertPasswordNotBreached } from '../../../core/utils/password-policy.js';
import { TokenService } from '../../../core/utils/token.service.js';
import { PushService } from '../../../utils/push.js';
import { refreshTokenTtl, sessionExpiresAt } from '../session-policy.js';
import { decryptSecret, encryptSecret, MfaService } from './mfa.service.js';
import { NotificationService } from './notification.service.js';
import securityService from './security.service.js';

export const MAX_FAILED_ATTEMPTS = 5;

/**
 * How long the account lock lasts once `MAX_FAILED_ATTEMPTS` is reached.
 *
 * Shortened deliberately from the 30 minutes it used to be, because the lock is
 * also a denial-of-service lever: it is global to the account and reachable from
 * any address, so an attacker who knows an address can set it without ever
 * knowing the password. `authLimiter` allows ten requests per fifteen minutes per
 * address, which is two complete lockout cycles, so five requests per window is
 * enough to keep a known account locked more or less permanently. Five minutes
 * cuts that window six-fold.
 *
 * What the shorter lock costs: an attacker willing to wait can test five
 * passwords every five minutes rather than every thirty -- sixty attempts an hour
 * instead of ten. That remains an impractical rate for guessing a password, and
 * `authLimiter` bounds attempts per address on top of it. A passkey login does
 * not consult this lock, so a locked account is never fully locked out.
 *
 * The interval is also the single source of the durations quoted in the lock
 * messages below, so the text cannot drift away from the value.
 */
export const LOCK_TIME_MS = 5 * 60 * 1000; // 5 minutes

/** Minutes in `LOCK_TIME_MS`, for the messages that quote the lock length. */
export const LOCK_TIME_MINUTES = LOCK_TIME_MS / (60 * 1000);

/**
 * Scalar user columns, selected explicitly.
 *
 * The user table stores `password`, `temporaryPasswordHash` and the MFA
 * material, so every read names the columns it needs instead of selecting the
 * whole row. The authorization tree is attached through `roleAssignments` with
 * the same nested include the rest of the codebase uses, so
 * `roleContextFromUser` — and the A-1-g multi-role resolution above it — reads
 * exactly the shape it has always read.
 */

/** Columns `toSafeAuthUser` / `roleContextFromUser` read. */
const SAFE_USER_FIELDS = {
  id: true,
  name: true,
  email: true,
  phone: true,
  isActive: true,
  emailVerified: true,
  createdAt: true,
  updatedAt: true,
  mfaEnabled: true,
  mfaRecoveryPending: true,
};

/** Password login additionally needs the credential + lock state. */
const LOGIN_USER_FIELDS = {
  ...SAFE_USER_FIELDS,
  password: true,
  failedLoginAttempts: true,
  lockUntil: true,
  deletedAt: true,
  // Read only, so the pending-setup branch in `login` can recognise a student
  // who has not completed first login. It never reaches a response:
  // `toSafeAuthUser` is an allow-list that does not name it.
  temporaryPasswordHash: true,
};

/** OAuth login reads the lock/deactivation state but never the password. */
const OAUTH_USER_FIELDS = {
  ...SAFE_USER_FIELDS,
  lockUntil: true,
  deletedAt: true,
};

/** MFA verification is the only path that may read the encrypted secret. */
const MFA_USER_FIELDS = {
  ...SAFE_USER_FIELDS,
  mfaSecret: true,
};

/** Refresh rotates a session: it needs the identity, not the profile. */
const SESSION_USER_FIELDS = { id: true, email: true };

/**
 * Adds the authorization tree to a scalar whitelist.
 *
 * `roleAssignmentPermissionsInclude` is the shared nested include
 * (`user → roleAssignments → role → permissions → permission`), so the
 * assembled tree is the one `roleContextFromUser` has always consumed.
 * Selecting the scalars this way keeps the credential columns out of the read
 * while the relation is still loaded in the same statement.
 *
 * @param {object} fields scalar `select` whitelist
 * @returns {object} the same whitelist plus `roleAssignments`
 */
const withRoleAssignments = (fields) => ({
  ...fields,
  roleAssignments: roleAssignmentPermissionsInclude,
});

export class AuthService {
  /**
   * Return only fields that are safe to expose after authentication.
   * Credentials, MFA material, provider tokens, and passkeys stay server-side.
   */
  static toSafeAuthUser(user) {
    if (!user) return user;

    const roleContext = roleContextFromUser(user);

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      isActive: user.isActive,
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      // A-1-g: all roles, plus the highest-precedence one for legacy clients.
      roleId: roleContext.roleId,
      role: roleContext.role,
      roles: roleContext.roles,
      roleIds: roleContext.roleIds,
      userRole: roleContext.primaryRole ?? undefined,
      userRoles: roleContext.roleDetails,
      mfaEnabled: user.mfaEnabled || false,
      mfaRecoveryPending: user.mfaRecoveryPending || false,
    };
  }

  /**
   * Role claims written into access tokens. They are a routing hint only:
   * authorization always re-resolves the assignment set from the database.
   */
  static tokenRoleClaims(user) {
    const roleContext = roleContextFromUser(user);
    return {
      roleId: roleContext.roleId,
      role: roleContext.role,
      roles: roleContext.roles,
    };
  }

  /**
   * Server-side MFA challenges bind /auth/mfa/verify completions to a
   * preceding successful credential check (the mfa_required login response).
   * Keyed by userId so a challenge can never be replayed across accounts;
   * 5-minute TTL and one-time use. Redis-backed (shared across instances,
   * atomic consumption, survives restarts) whenever config.redis.enabled —
   * required for multi-instance deployments — or the previous in-process
   * memory mode for single-instance dev. Redis is never silently bypassed:
   * when enabled, an unavailable client fails closed (503 on issue, denial on
   * consume).
   */
  static mfaChallenges = MfaChallengeStore.create();

  static async issueMfaChallenge(userId) {
    return AuthService.mfaChallenges.issue(userId);
  }

  static async consumeMfaChallenge(userId, challenge) {
    return AuthService.mfaChallenges.consume(userId, challenge);
  }

  /**
   * Cleans up all existing sessions for a specific device/fingerprint.
   * This prevents duplicate entries when a user re-logs in, ensuring only one session per device.
   */
  static async cleanupExistingSessionsForDevice(userId, fingerprint) {
    if (!fingerprint) return;

    try {
      const deleted = await prisma.refreshToken.deleteMany({
        where: { userId, fingerprint },
      });

      if (deleted.count > 0) {
        logger.info(
          `Cleaned up ${deleted.count} existing session(s) for device fingerprint ${fingerprint.substring(0, 8)}...`,
        );
      }
    } catch (error) {
      logger.error('Failed to cleanup existing sessions', { error });
    }
  }

  /**
   * Sends push notifications to all of a user's subscribed devices.
   */
  static async sendPushNotification(userId, title, body) {
    try {
      const subscriptions = await prisma.pushSubscription.findMany({
        where: { userId },
      });
      for (const sub of subscriptions) {
        PushService.sendNotification(sub, { title, body }).catch(() => {});
      }
    } catch (error) {
      logger.error('Failed to send push notification', { error });
    }
  }

  static async login(data, deviceInfo, rememberMe = false) {
    // Security check: Is this device or IP blacklisted?
    await securityService.checkBlacklist({
      ip: deviceInfo?.ip,
      fingerprint: deviceInfo?.fingerprint,
      email: data?.email,
    });

    const user = await prisma.user.findUnique({
      where: { email: data.email },
      select: withRoleAssignments(LOGIN_USER_FIELDS),
    });

    if (!user) {
      await AuditService.log({
        action: AuditAction.LOGIN_FAILURE,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        details: { email: data.email, reason: 'User not found' },
      });
      throw new UnauthorizedError('Invalid credentials');
    }

    if (user.deletedAt) {
      await AuditService.log({
        userId: user.id,
        action: AuditAction.LOGIN_FAILURE,
        details: { email: data.email, reason: 'Account deleted' },
      });
      throw new UnauthorizedError('Account no longer exists.');
    }

    if (user.lockUntil && user.lockUntil > new Date()) {
      await AuditService.log({
        userId: user.id,
        action: AuditAction.ACCOUNT_LOCKED,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
      });
      const remainingMinutes = Math.ceil(
        (user.lockUntil.getTime() - Date.now()) / (60 * 1000),
      );
      throw new ForbiddenError(
        `Account locked. Try again in ${remainingMinutes} minutes.`,
      );
    }

    if (!user.isActive) {
      if (user.emailVerified) {
        throw new ForbiddenError(
          'Your account has been deactivated by an administrator. Please contact support.',
        );
      }

      throw new ForbiddenError(
        'Account is inactive. Please verify your email.',
      );
    }

    if (!user.password) {
      await AuditService.log({
        userId: user.id,
        action: AuditAction.LOGIN_FAILURE,
        details: {
          email: data.email,
          reason: 'Attempted password login on OAuth account',
        },
      });
      throw new UnauthorizedError('Please login with your social account.');
    }

    const isPasswordValid = await comparePassword(data.password, user.password);

    if (!isPasswordValid) {
      // A provisioned student whose first login is still pending cannot sign in
      // here at all: `users.password` holds a throwaway hash that no password
      // satisfies, and the temporary credential is verified only by
      // `POST /api/auth/student-login`, which matches on a student number. Left
      // alone this path answers "invalid password" with a countdown, so the
      // student retries, burns the shared lockout budget, and the real cause
      // stays invisible.
      //
      // This branch therefore answers guidance instead of a failure. It does
      // **not** verify the temporary password, issue a token or start a session,
      // and it deliberately writes nothing: no `failedLoginAttempts` increment
      // and no `lockUntil`, because nothing here could ever have succeeded and
      // the shared counter also gates the endpoint the student actually needs.
      // Brute force gains nothing either — the stored hash is of random bytes.
      if (user.temporaryPasswordHash) {
        await AuditService.log({
          userId: user.id,
          action: AuditAction.LOGIN_FAILURE,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: { reason: 'First login pending; student sign-in required' },
        });

        throw new ForbiddenError(
          'This account is waiting for its first sign-in. Open /auth/student and sign in with your Student Number and temporary password — not your email address.',
          'STUDENT_SETUP_REQUIRED',
        );
      }

      const newAttempts = user.failedLoginAttempts + 1;
      const isLocking = newAttempts >= MAX_FAILED_ATTEMPTS;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: isLocking ? 0 : newAttempts,
          lockUntil: isLocking ? new Date(Date.now() + LOCK_TIME_MS) : null,
        },
      });

      if (isLocking) {
        await AuditService.log({
          userId: user.id,
          action: AuditAction.ACCOUNT_LOCKED,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: { reason: 'Max attempts reached' },
        });
        await NotificationService.create(user.id, {
          type: 'account_locked',
          title: 'Account Locked',
          body: `Maximum login attempts reached. Your account has been locked for ${LOCK_TIME_MINUTES} minutes.`,
        }).catch(() => {});
        throw new ForbiddenError(
          `Maximum login attempts reached. Account locked for ${LOCK_TIME_MINUTES} minutes.`,
        );
      }

      await AuditService.log({
        userId: user.id,
        action: AuditAction.LOGIN_FAILURE,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        details: { remainingAttempts: MAX_FAILED_ATTEMPTS - newAttempts },
      });
      throw new UnauthorizedError(
        `Invalid credentials. ${MAX_FAILED_ATTEMPTS - newAttempts} attempts remaining.`,
      );
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginAttempts: 0, lockUntil: null },
    });

    // Which space the credentials were presented in. This is a **backend**
    // decision, not a frontend one: the tab a visitor picked is a hint, and a
    // caller can always omit it or forge it, so the rule has to be enforced
    // here or it is not enforced at all.
    //
    // The policy is the one `api_contracts.md` § 6 already states for the
    // student surface — a `USER` role **and** a `StudentProfile` — applied to
    // this endpoint. It is checked only after the password has been proven
    // correct, so a caller who does not hold the credential learns nothing about
    // whether an address belongs to a student; they get the ordinary failure.
    //
    // The flag can only narrow: `undefined` and `teacher` behave exactly as
    // before, so nothing that worked yesterday is refused today. A teacher
    // signing in through the Student Space is refused here rather than by the
    // tab they clicked.
    if (data.space === 'student') {
      const roleContext = roleContextFromUser(user);
      const isUserAccount = roleContext.roles.includes('USER');

      const studentProfile = isUserAccount
        ? await prisma.studentProfile.findUnique({
            where: { userId: user.id },
            select: { id: true },
          })
        : null;

      if (!isUserAccount || !studentProfile) {
        await AuditService.log({
          userId: user.id,
          action: AuditAction.LOGIN_FAILURE,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: { reason: 'Student Space used by a non-student account' },
        });

        throw new ForbiddenError(
          'This account is not a student account. Use the Teacher Space to sign in.',
          'NOT_A_STUDENT_ACCOUNT',
        );
      }
    }

    if (user.mfaEnabled && !user.mfaRecoveryPending) {
      return {
        status: 'mfa_required',
        userId: user.id,
        mfaChallenge: await AuthService.issueMfaChallenge(user.id),
        message: 'Two-factor authentication required',
      };
    }

    const sessionId = uuidv4();
    const accessToken = await generateAccessToken({
      userId: user.id,
      ...AuthService.tokenRoleClaims(user),
      sessionId,
    });
    const refreshToken = await generateRefreshToken(
      { userId: user.id },
      refreshTokenTtl(rememberMe),
    );

    let isNew = true;
    let os = 'Unknown';
    let browser = 'Unknown';

    try {
      const deviceResult = await DeviceService.trackDevice(user.id, deviceInfo);
      if (deviceResult && deviceResult.isNew !== undefined) {
        isNew = deviceResult.isNew;
      }
      const uaResult = DeviceService.parseUA(deviceInfo.ua || '');
      if (uaResult?.os) {
        os = uaResult.os;
      }
      if (uaResult?.browser) {
        browser = uaResult.browser;
      }
    } catch (error) {
      logger.warn('Device tracking/parsing failed during login, continuing', {
        error: error.message,
      });
    }

    const location = await GeoService.getLocation(deviceInfo.ip || '');

    // Only alert if this is a newly recognized device/browser
    if (isNew) {
      await EmailService.bestEffort('new-login alert', () =>
        EmailService.sendNewLoginAlert(
          user.email,
          {
            ip: deviceInfo.ip,
            os,
            browser,
            location,
          },
          user.id,
        ),
      );
      await AuthService.sendPushNotification(
        user.id,
        'New Login Detected',
        `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
      );
      await NotificationService.create(user.id, {
        type: 'new_login',
        title: 'New Login Detected',
        body: `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
        metadata: { ip: deviceInfo.ip },
      }).catch(() => {});
    }

    // Clean up any existing sessions for this device before creating a new one
    await AuthService.cleanupExistingSessionsForDevice(
      user.id,
      deviceInfo.fingerprint,
    );

    const refreshExpiresAt = sessionExpiresAt(rememberMe);

    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: refreshExpiresAt,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        fingerprint: deviceInfo.fingerprint,
        rememberMe,
      },
    });

    const userWithoutPassword = AuthService.toSafeAuthUser(user);

    await AuditService.log({
      userId: user.id,
      action: AuditAction.LOGIN_SUCCESS,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    await ActivityLogService.log({
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      description: 'Successfully logged in with email and password',
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    // `sessionExpiresAt` is the row's absolute deadline, not `now + TTL`. The
    // caller writes the cookie against it, so the browser cannot hold a
    // persistent cookie for a session the server already considers over (O-4).
    return {
      user: userWithoutPassword,
      accessToken,
      refreshToken,
      sessionExpiresAt: refreshExpiresAt,
    };
  }
  static async loginWithOAuth(profile, deviceInfo, rememberMe = true) {
    const { email, provider, providerAccountId, emailVerified } = profile;

    if (emailVerified !== true) {
      throw new UnauthorizedError('OAuth email address is not verified');
    }

    // Security check: Is this device or IP blacklisted?
    await securityService.checkBlacklist({
      ip: deviceInfo?.ip,
      fingerprint: deviceInfo?.fingerprint,
      email: email,
    });

    // Public registration is closed. OAuth may only authenticate an identity
    // that is ALREADY linked to an existing account, matched strictly on the
    // provider account id. A first-time identity must never provision a user,
    // profile or account row, and an unlinked email must never be silently
    // linked to an existing account — linking is an explicit, authenticated
    // action (POST /api/users/accounts).
    const accountRow = await prisma.account.findUnique({
      where: {
        provider_providerAccountId: { provider, providerAccountId },
      },
      select: {
        id: true,
        userId: true,
        provider: true,
        providerAccountId: true,
      },
    });

    const account = accountRow && {
      ...accountRow,
      user: await prisma.user.findUnique({
        where: { id: accountRow.userId },
        select: withRoleAssignments(OAUTH_USER_FIELDS),
      }),
    };

    if (!account?.user) {
      // One message for every unmatched identity, so the response cannot be
      // used to probe whether an arbitrary email address has an account.
      throw new UnauthorizedError(
        'Sign-in is not available for this account. Ask your professor to create or link it.',
      );
    }

    const user = account.user;

    if (user.deletedAt) {
      throw new UnauthorizedError('Account no longer exists.');
    }
    if (user.lockUntil && user.lockUntil > new Date()) {
      const remainingMinutes = Math.ceil(
        (user.lockUntil.getTime() - Date.now()) / (60 * 1000),
      );
      throw new ForbiddenError(
        `Account locked. Try again in ${remainingMinutes} minutes.`,
      );
    }
    // Fail secure: a deactivated account is not eligible, and OAuth must no
    // longer activate an unverified account, because self-registration is gone.
    if (!user.isActive) {
      throw new ForbiddenError(
        'Your account has been deactivated by an administrator. Please contact support.',
      );
    }

    if (user.mfaEnabled && !user.mfaRecoveryPending) {
      return {
        status: 'mfa_required',
        userId: user.id,
        mfaChallenge: await AuthService.issueMfaChallenge(user.id),
        message: 'Two-factor authentication required',
      };
    }

    const sessionId = uuidv4();
    const accessToken = await generateAccessToken({
      userId: user.id,
      ...AuthService.tokenRoleClaims(user),
      sessionId,
    });
    const refreshToken = await generateRefreshToken(
      { userId: user.id },
      refreshTokenTtl(rememberMe),
    );

    let isNew = true;
    let os = 'Unknown';
    let browser = 'Unknown';

    try {
      const deviceResult = await DeviceService.trackDevice(user.id, deviceInfo);
      if (deviceResult && deviceResult.isNew !== undefined) {
        isNew = deviceResult.isNew;
      }
      const uaResult = DeviceService.parseUA(deviceInfo.ua || '');
      if (uaResult?.os) {
        os = uaResult.os;
      }
      if (uaResult?.browser) {
        browser = uaResult.browser;
      }
    } catch (error) {
      logger.warn('Device tracking/parsing failed during login, continuing', {
        error: error.message,
      });
    }
    const location = await GeoService.getLocation(deviceInfo.ip || '');

    if (isNew) {
      await EmailService.bestEffort('new-login alert', () =>
        EmailService.sendNewLoginAlert(
          user.email,
          {
            ip: deviceInfo.ip,
            os,
            browser,
            location,
          },
          user.id,
        ),
      );
      await AuthService.sendPushNotification(
        user.id,
        'New Login Detected',
        `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
      );
      await NotificationService.create(user.id, {
        type: 'new_login',
        title: 'New Login Detected',
        body: `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
        metadata: { ip: deviceInfo.ip },
      }).catch(() => {});
    }

    await AuthService.cleanupExistingSessionsForDevice(
      user.id,
      deviceInfo.fingerprint,
    );

    const refreshExpiresAt = sessionExpiresAt(rememberMe);

    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: refreshExpiresAt,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        fingerprint: deviceInfo.fingerprint,
        rememberMe,
      },
    });

    const userWithoutPassword = AuthService.toSafeAuthUser(user);

    await AuditService.log({
      userId: user.id,
      action: AuditAction.LOGIN_SUCCESS,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
      details: { provider },
    });

    await ActivityLogService.log({
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      description: `Successfully logged in with ${provider}`,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    // `sessionExpiresAt` is the row's absolute deadline, not `now + TTL`. The
    // caller writes the cookie against it, so the browser cannot hold a
    // persistent cookie for a session the server already considers over (O-4).
    return {
      user: userWithoutPassword,
      accessToken,
      refreshToken,
      sessionExpiresAt: refreshExpiresAt,
    };
  }

  static async refresh(token, deviceInfo) {
    // Security check: Is this device or IP blacklisted?
    await securityService.checkBlacklist({
      ip: deviceInfo?.ip,
      fingerprint: deviceInfo?.fingerprint,
    });

    const _decoded = await verifyRefreshToken(token);
    const tokenHash = hashToken(token);

    const [storedTokenRow, isBlacklisted] = await Promise.all([
      prisma.refreshToken.findFirst({ where: { tokenHash } }),
      prisma.blacklistedToken.findFirst({ where: { tokenHash } }),
    ]);

    const storedToken = storedTokenRow && {
      ...storedTokenRow,
      user: await prisma.user.findUnique({
        where: { id: storedTokenRow.userId },
        select: withRoleAssignments(SESSION_USER_FIELDS),
      }),
    };

    // If the token is blacklisted, this is a CRITICAL security event
    // Someone is attempting to use a revoked token - revoke ALL sessions immediately
    // EXCEPT if the reason was a manual revocation or a simple session termination.
    if (isBlacklisted) {
      const userId = isBlacklisted.userId;
      const criticalReasons = [
        'Fingerprint mismatch (High Risk)',
        'Suspicious activity',
        'Token reuse',
      ];
      const isCritical = criticalReasons.includes(isBlacklisted.reason);

      if (isCritical) {
        // Nuclear option: delete all active sessions for this user
        await prisma.refreshToken.deleteMany({ where: { userId } });

        await AuditService.log({
          userId,
          action: AuditAction.REFRESH_REUSE_DETECTION,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: {
            reason: 'Blacklisted token reuse - all sessions revoked',
            blacklistedReason: isBlacklisted.reason,
          },
        });

        throw new UnauthorizedError(
          'Security violation: This session was revoked. All your sessions have been terminated.',
        );
      }

      // For non-critical revocations (manual, etc.), just throw 401 for this token
      throw new UnauthorizedError('Session has been revoked.');
    }

    if (!storedToken) {
      await AuditService.log({
        action: AuditAction.REFRESH_REUSE_DETECTION,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        details: { reason: 'Token not in DB' },
      });
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    if (storedToken.expiresAt < new Date()) {
      await prisma.refreshToken
        .delete({ where: { id: storedToken.id } })
        .catch(() => {});
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    // ADAPTIVE FINGERPRINTING
    // If fingerprint changes, we analyze the risk.
    if (
      storedToken.fingerprint &&
      deviceInfo.fingerprint &&
      storedToken.fingerprint !== deviceInfo.fingerprint
    ) {
      // Adaptive Logic: Check if IP is the same
      const isSameIp = storedToken.ipAddress === deviceInfo.ip;

      if (isSameIp) {
        // Low Risk: Likely a browser update or minor change on same network.
        // Action: Allow, but log warning.
        logger.warn('Fingerprint drift detected (Low Risk - Same IP)', {
          userId: storedToken.userId,
          stored: `${storedToken.fingerprint.substring(0, 8)}...`,
          provided: `${deviceInfo.fingerprint.substring(0, 8)}...`,
        });

        await AuditService.log({
          userId: storedToken.userId,
          action: AuditAction.SUSPICIOUS_ACTIVITY,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: {
            reason: 'Fingerprint drift (Low Risk)',
            note: 'Allowed refresh due to matching IP address',
          },
        });
      } else {
        // High Risk: Fingerprint changed AND IP changed.
        // Action: Block, Revoke, and Alert.
        logger.warn('Fingerprint mismatch detected - High Risk', {
          stored: `${storedToken.fingerprint.substring(0, 8)}...`,
          provided: `${deviceInfo.fingerprint.substring(0, 8)}...`,
          storedIp: storedToken.ipAddress,
          providedIp: deviceInfo.ip,
        });

        // Revoke this specific session
        await prisma.refreshToken.delete({ where: { id: storedToken.id } });

        // Blacklist the token
        await prisma.blacklistedToken
          .create({
            data: {
              tokenHash,
              userId: storedToken.userId,
              expiresAt: storedToken.expiresAt,
              reason: 'Fingerprint + IP mismatch (High Risk)',
            },
          })
          .catch(() => {});

        // Log Critical Event
        await AuditService.log({
          userId: storedToken.userId,
          action: AuditAction.SUSPICIOUS_ACTIVITY,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: {
            reason: 'Fingerprint mismatch (High Risk)',
            severity: 'CRITICAL',
            storedFingerprint: `${storedToken.fingerprint.substring(0, 8)}...`,
            providedFingerprint: `${deviceInfo.fingerprint.substring(0, 8)}...`,
          },
        });

        // Alert User (security email is best-effort: it must never mask the 401)
        await EmailService.sendSecurityAlert(
          storedToken.user.email,
          {
            reason: 'Fingerprint mismatch (High Risk)',
            severity: 'CRITICAL',
            ipAddress: deviceInfo.ip,
            userAgent: deviceInfo.ua,
          },
          storedToken.userId,
        ).catch((err) => {
          logger.warn('Failed to send security alert email', {
            userId: storedToken.userId,
            error: err?.message,
          });
        });

        throw new UnauthorizedError(
          'Security Verification Failed. New device detected. Please log in again.',
        );
      }
    }

    const sessionId = uuidv4();
    const newAccessToken = await generateAccessToken({
      userId: storedToken.user.id,
      ...AuthService.tokenRoleClaims(storedToken.user),
      sessionId,
    });
    // Rotation inherits the parent deadline; it never grants a fresh window.
    // `T2` and Remember Me are absolute, so a rotating session must not extend
    // itself — otherwise a stolen refresh token renews for as long as it is
    // replayed. The remaining time is what the new token is minted with, so the
    // row, the token `exp` and the cookie all point at the same instant.
    //
    // `Math.max(1, ...)` covers the sub-second remainder: the expiry check above
    // is strict (`< now`), so a token with 400 ms left still reaches this line,
    // and `parseExpiration` rejects a zero or negative lifetime outright.
    const remainingSeconds = Math.max(
      1,
      Math.floor((storedToken.expiresAt.getTime() - Date.now()) / 1000),
    );

    const newRefreshToken = await generateRefreshToken(
      { userId: storedToken.user.id },
      `${remainingSeconds}s`,
    );

    await DeviceService.trackDevice(storedToken.userId, deviceInfo);

    // Atomic consume-and-rotate: the compare-and-set update below is the
    // serialization point. A concurrent replay of the same token loses the
    // race here (0 rows) and is treated as token reuse per the existing
    // critical-revocation policy.
    const consumed = await prisma.refreshToken.updateMany({
      where: {
        id: storedToken.id,
        tokenHash,
      },
      data: { tokenHash: `consumed:${tokenHash}` },
    });

    if (consumed.count !== 1) {
      // The token was consumed by a concurrent request that won the race.
      // Single consumption is guaranteed by the compare-and-set above, so
      // this request can safely fail closed with a plain 401 — the nuclear
      // reuse policy stays reserved for genuinely blacklisted tokens.
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    // The parent's instant, not `now + TTL`: the same value the token above was
    // minted with, so row and token cannot drift apart.
    const refreshExpiresAt = storedToken.expiresAt;

    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: hashToken(newRefreshToken),
        userId: storedToken.userId,
        expiresAt: refreshExpiresAt,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        fingerprint: deviceInfo.fingerprint,
        rememberMe: storedToken.rememberMe,
      },
    });

    await AuditService.log({
      userId: storedToken.userId,
      action: AuditAction.REFRESH_SUCCESS,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
      rememberMe: storedToken.rememberMe,
      // O-4: the deadline the rotated row inherited from its parent. Returning it
      // is what stops the cookie from being re-stamped with a fresh window.
      sessionExpiresAt: refreshExpiresAt,
      user: {
        userId: storedToken.user.id,
        role: AuthService.tokenRoleClaims(storedToken.user).role,
        roles: AuthService.tokenRoleClaims(storedToken.user).roles,
        email: storedToken.user.email,
      },
    };
  }

  // New User-Requested Method for Access-Only Refresh (No Rotation)
  static async refreshAccessOnly(token, deviceInfo) {
    // 1. Verify and Hash
    const _decoded = await verifyRefreshToken(token);
    const tokenHash = hashToken(token);

    // 2. Check DB and Blacklist
    const [storedTokenRow, isBlacklisted] = await Promise.all([
      prisma.refreshToken.findFirst({ where: { tokenHash } }),
      prisma.blacklistedToken.findFirst({ where: { tokenHash } }),
    ]);

    const storedToken = storedTokenRow && {
      ...storedTokenRow,
      user: await prisma.user.findUnique({
        where: { id: storedTokenRow.userId },
        select: withRoleAssignments(SESSION_USER_FIELDS),
      }),
    };

    if (isBlacklisted) {
      // ... (Security Logic Same as Refresh) ...
      const userId = isBlacklisted.userId;
      const criticalReasons = [
        'Fingerprint mismatch (High Risk)',
        'Suspicious activity',
        'Token reuse',
      ];
      const isCritical = criticalReasons.includes(isBlacklisted.reason);

      if (isCritical) {
        await prisma.refreshToken.deleteMany({ where: { userId } });
        await AuditService.log({
          userId,
          action: AuditAction.REFRESH_REUSE_DETECTION,
          ipAddress: deviceInfo.ip,
          userAgent: deviceInfo.ua,
          details: {
            reason: 'Blacklisted token reuse (Access Only)',
            blacklistedReason: isBlacklisted.reason,
          },
        });
        throw new UnauthorizedError('Security violation: Session revoked.');
      }

      throw new UnauthorizedError('Session revoked.');
    }

    if (!storedToken) {
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    if (storedToken.expiresAt < new Date()) {
      await prisma.refreshToken
        .delete({ where: { id: storedToken.id } })
        .catch(() => {});
      throw new UnauthorizedError('Invalid or expired refresh token');
    }

    // 3. Security Check (Fingerprint)
    if (
      storedToken.fingerprint &&
      deviceInfo.fingerprint &&
      storedToken.fingerprint !== deviceInfo.fingerprint
    ) {
      // Strict check for access-only refresh? Or same adaptive logic?
      // Let's stick to the existing Adaptive Logic for consistency
      const isSameIp = storedToken.ipAddress === deviceInfo.ip;
      if (!isSameIp) {
        await prisma.refreshToken.delete({ where: { id: storedToken.id } });
        await prisma.blacklistedToken
          .create({
            data: {
              tokenHash,
              userId: storedToken.userId,
              expiresAt: storedToken.expiresAt,
              reason: 'Fingerprint mismatch (AccessOnly)',
            },
          })
          .catch(() => {});
        throw new UnauthorizedError('Security Verification Failed.');
      }
    }

    // 4. Generate NEW Access Token
    const sessionId = storedToken.id; // Reuse session ID? Or storedToken.id IS the session ID based on schema?
    // In previous code: id: sessionId. So yes.

    const newAccessToken = await generateAccessToken({
      userId: storedToken.user.id,
      ...AuthService.tokenRoleClaims(storedToken.user),
      sessionId,
    });

    // 5. Update lastUsedAt (User Requirement)
    await prisma.refreshToken.update({
      where: { id: storedToken.id },
      data: {
        lastUsedAt: new Date(),
      },
    });

    // 6. Return Tokens and User Info
    return {
      accessToken: newAccessToken,
      refreshToken: token,
      rememberMe: storedToken.rememberMe,
      // O-4: an access-only refresh does not rotate anything, so the cookie must
      // be re-stamped with the same instant it already had. Successive calls
      // therefore never extend the session.
      sessionExpiresAt: storedToken.expiresAt,
      user: {
        userId: storedToken.user.id,
        role: AuthService.tokenRoleClaims(storedToken.user).role,
        roles: AuthService.tokenRoleClaims(storedToken.user).roles,
        email: storedToken.user.email,
      },
    };
  }

  static async logout(token, deviceInfo = {}) {
    const tokenHash = hashToken(token);
    const refreshToken = await prisma.refreshToken.findFirst({
      where: { tokenHash },
    });

    if (refreshToken?.userId) {
      await ActivityLogService.log({
        userId: refreshToken.userId,
        action: 'LOGOUT_SUCCESS',
        description: 'User logged out successfully',
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
      });
    }

    const result = await prisma.refreshToken.deleteMany({
      where: { tokenHash },
    });

    if (refreshToken) {
      await prisma.blacklistedToken
        .create({
          data: {
            tokenHash,
            userId: refreshToken.userId,
            expiresAt: refreshToken.expiresAt,
            reason: 'User logout',
          },
        })
        .catch(() => {});
    }

    await AuditService.log({
      action: AuditAction.LOGOUT,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
      details: { tokenHash, deletedCount: result.count },
    });
  }

  static async verifyEmail(token) {
    // AA-3: only SHA-256 hashes are stored. Look up by the hash of the
    // presented raw token, then consume it atomically (single-use) BEFORE any
    // account effect, so concurrent requests yield at most one success.
    if (!token || typeof token !== 'string') {
      throw new BadRequestError('Invalid or expired verification token');
    }
    const tokenHash = TokenService.hashToken(token);
    const now = new Date();

    // `action` is load-bearing, not decoration. `verification_token` holds both
    // email-verification tokens (`GENERAL`) and MFA email-recovery tokens
    // (`MFA_RECOVERY`) in one table, and both are stored as a SHA-256 hash with no
    // other distinguishing column. Without this filter, an MFA recovery link
    // would satisfy email verification: presenting it here would mark the
    // address verified and activate the account, which is not what the recovery
    // flow was authorised to do.
    const vToken = await prisma.verificationToken.findFirst({
      where: { token: tokenHash, action: 'GENERAL' },
    });
    if (!vToken || vToken.expiresAt <= now) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    // Same criterion on the consume, so the row this request removes is the row
    // it just validated, and never a recovery token.
    const consumed = await prisma.verificationToken.deleteMany({
      where: { token: tokenHash, action: 'GENERAL', expiresAt: { gt: now } },
    });
    if (consumed.count !== 1) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    // A verification link is not a way back from an administrative suspension.
    //
    // Every account-creation path starts `isActive: true`: `createAccount`
    // defaults it (`core/identity/create-account.js`), the student path passes
    // `true` explicitly, and the invitation path omits it and therefore takes the
    // default. So `isActive: false` on this row cannot mean "new and unverified"
    // — it can only be an administrator's suspension. Marking the address
    // verified is still correct and still happens; reactivating the account is
    // not, and would let a confirmation e-mail sent before the suspension undo
    // the decision that followed it.
    const account = await prisma.user.findUnique({
      where: { id: vToken.userId },
      select: { isActive: true },
    });

    await prisma.user.update({
      where: { id: vToken.userId },
      data: {
        emailVerified: new Date(),
        // Untouched when the account is suspended; otherwise unchanged behaviour.
        ...(account?.isActive === false ? {} : { isActive: true }),
      },
    });

    await ActivityLogService.log({
      userId: vToken.userId,
      action: 'EMAIL_VERIFIED',
      description: 'User successfully verified their email address',
      ipAddress: 'N/A',
      userAgent: 'N/A',
    });

    await AuditService.log({
      userId: vToken.userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { reason: 'Email verified' },
    });

    await NotificationService.create(vToken.userId, {
      type: 'email_verified',
      title: 'Email Verified',
      body: 'Your email address has been verified successfully.',
    }).catch(() => {});

    return { success: true, message: 'Email verified successfully' };
  }

  static async forgotPassword(email) {
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: { id: true, email: true },
    });

    if (!user) {
      return {
        success: true,
        message: 'If an account exists, a reset link has been sent',
      };
    }

    const resetToken = await TokenService.createPasswordResetToken(user.email);
    const resetLink = `${config.appUrl}/auth/reset-password?token=${resetToken.token}`;
    // The reset token is already stored: a provider failure must not turn a
    // successful request into an error the user would read as "try again".
    await EmailService.bestEffort('password-reset email', () =>
      EmailService.sendPasswordResetEmail(user.email, resetLink),
    );

    return {
      success: true,
      message: 'If an account exists, a reset link has been sent',
    };
  }

  static async resetPassword(token, data) {
    // AA-3: only SHA-256 hashes are stored. Read the token binding, then
    // atomically consume it (single-use) BEFORE any account effect, so
    // concurrent requests yield at most one success.
    if (!token || typeof token !== 'string') {
      throw new BadRequestError('Invalid or expired reset token');
    }
    const tokenHash = TokenService.hashToken(token);
    const now = new Date();

    const resetToken = await prisma.passwordResetToken.findFirst({
      where: { token: tokenHash },
    });
    if (!resetToken || resetToken.expiresAt <= now) {
      throw new BadRequestError('Invalid or expired reset token');
    }

    // A known-breached password is refused before the single-use token is
    // consumed, so the user keeps a valid reset link and can simply choose
    // another one. Fail-open on an HIBP outage: see `password-policy.js`.
    await assertPasswordNotBreached(data.password);

    const consumed = await prisma.passwordResetToken.deleteMany({
      where: { token: tokenHash, expiresAt: { gt: now } },
    });
    if (consumed.count !== 1) {
      throw new BadRequestError('Invalid or expired reset token');
    }

    const hashedPassword = await hashPassword(data.password);
    const user = await prisma.user.findUnique({
      where: { email: resetToken.email },
      select: { id: true },
    });
    if (!user) throw new BadRequestError('Invalid or expired reset token');

    // One transaction, three statements, in the original order: the password
    // change and both revocations either all land or none do.
    await prisma.$transaction([
      prisma.user.update({
        where: { email: resetToken.email },
        data: { password: hashedPassword },
      }),
      // Invalidate any other outstanding reset links for this email.
      prisma.passwordResetToken.deleteMany({
        where: { email: resetToken.email },
      }),
      prisma.refreshToken.deleteMany({ where: { userId: user.id } }),
    ]);

    await ActivityLogService.log({
      userId: user.id,
      action: 'PASSWORD_RESET',
      description: 'Password was reset successfully via email link',
      ipAddress: data.ip || 'Unknown',
      userAgent: data.ua || 'Unknown',
    });

    await AuditService.log({
      userId: user.id,
      action: AuditAction.UPDATE_PASSWORD,
      details: { method: 'forgot-password' },
    });

    return { success: true, message: 'Password reset successfully' };
  }

  static async verifyMfa(userId, data, deviceInfo) {
    const rememberMe = data.rememberMe || false;
    const userRow = await prisma.user.findUnique({
      where: { id: userId },
      select: withRoleAssignments(MFA_USER_FIELDS),
    });

    // Recovery codes are read in the same request but not nested in the select,
    // so the assembled row keeps the published shape.
    const user = userRow
      ? {
          ...userRow,
          mfaRecoveryCodes: await prisma.mfaRecoveryCode.findMany({
            where: { userId },
          }),
        }
      : null;

    if (!user?.mfaEnabled) {
      throw new UnauthorizedError('MFA not enabled or user not found');
    }

    // The completion must be bound to a challenge issued by a preceding
    // successful credential check. Without this, anyone with the password
    // alone could mint a session by calling MFA verification directly.
    if (!(await AuthService.consumeMfaChallenge(userId, data.mfaChallenge))) {
      throw new UnauthorizedError(
        'Invalid or expired MFA challenge. Please log in again.',
      );
    }

    let isValid = false;

    if (data.token) {
      if (!user.mfaSecret) throw new Error('MFA secret missing');
      const plainSecret = decryptSecret(user.mfaSecret);
      isValid = MfaService.verifyToken(data.token, plainSecret);
    } else if (data.recoveryCode) {
      let codeRecord = null;
      for (const c of user.mfaRecoveryCodes) {
        if (!c.used) {
          if (
            await argon2.verify(c.codeHash, data.recoveryCode.toUpperCase())
          ) {
            codeRecord = c;
            break;
          }
        }
      }

      if (codeRecord) {
        isValid = true;
        await prisma.mfaRecoveryCode.update({
          where: { id: codeRecord.id },
          data: { used: true },
        });
      }
    }

    if (!isValid) {
      await AuditService.log({
        userId: user.id,
        action: AuditAction.LOGIN_FAILURE,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        details: { reason: 'Invalid MFA token/code' },
      });
      throw new UnauthorizedError('Invalid verification code');
    }

    const sessionId = uuidv4();
    const accessToken = await generateAccessToken({
      userId: user.id,
      ...AuthService.tokenRoleClaims(user),
      sessionId,
    });

    const refreshToken = await generateRefreshToken(
      { userId: user.id },
      refreshTokenTtl(rememberMe),
    );

    const { isNew } = await DeviceService.trackDevice(user.id, deviceInfo);

    const { os, browser } = DeviceService.parseUA(deviceInfo.ua || '');
    const location = await GeoService.getLocation(deviceInfo.ip || '');

    // Only alert if this is a newly recognized device/browser
    if (isNew) {
      await EmailService.bestEffort('new-login alert', () =>
        EmailService.sendNewLoginAlert(
          user.email,
          {
            ip: deviceInfo.ip,
            os,
            browser,
            location,
          },
          user.id,
        ),
      );
      await AuthService.sendPushNotification(
        user.id,
        'New Login Detected',
        `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
      );
      await NotificationService.create(user.id, {
        type: 'new_login',
        title: 'New Login Detected',
        body: `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
        metadata: { ip: deviceInfo.ip },
      }).catch(() => {});
    }

    // Clean up any existing sessions for this device before creating a new one
    await AuthService.cleanupExistingSessionsForDevice(
      user.id,
      deviceInfo.fingerprint,
    );

    const refreshExpiresAt = sessionExpiresAt(rememberMe);

    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: refreshExpiresAt,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        fingerprint: deviceInfo.fingerprint,
        rememberMe,
      },
    });

    await AuditService.log({
      userId: user.id,
      action: AuditAction.LOGIN_SUCCESS,
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    await ActivityLogService.log({
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      description: 'Successfully logged in with MFA verification',
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
      metadata: { mfa: true },
    });

    const userWithoutPassword = AuthService.toSafeAuthUser(user);
    // `sessionExpiresAt` is the row's absolute deadline, not `now + TTL`. The
    // caller writes the cookie against it, so the browser cannot hold a
    // persistent cookie for a session the server already considers over (O-4).
    return {
      user: userWithoutPassword,
      accessToken,
      refreshToken,
      sessionExpiresAt: refreshExpiresAt,
    };
  }

  static async setupMfa(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    if (!user) throw new BadRequestError('User not found');

    const { secret, otpauth } = MfaService.generateSecret(user.email);
    const qrCode = await MfaService.generateQRCode(otpauth);
    return { secret, qrCode };
  }

  static async finalizeMfa(userId, secret, token) {
    const isValid = MfaService.verifyToken(token, secret);
    if (!isValid) throw new BadRequestError('Invalid verification code');

    const recoveryCodes = MfaService.generateRecoveryCodes();
    const hashedCodes = await MfaService.hashCodes(recoveryCodes);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: true,
          mfaSecret: encryptSecret(secret),
          mfaRecoveryPending: false,
        },
      }),
      // One INSERT per code, in the original order, inside the same transaction.
      ...hashedCodes.map((codeHash) =>
        prisma.mfaRecoveryCode.create({ data: { userId, codeHash } }),
      ),
    ]);

    await ActivityLogService.log({
      userId,
      action: 'MFA_ENABLED',
      description: 'Two-factor authentication has been enabled',
    });

    await AuditService.log({
      userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { action: 'mfa_enabled' },
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    await EmailService.bestEffort('mfa-enabled alert', () =>
      EmailService.sendMfaAlert(user?.email || '', true, userId),
    );
    await NotificationService.create(userId, {
      type: 'mfa_enabled',
      title: 'Two-Factor Authentication Enabled',
      body: 'Two-factor authentication has been enabled on your account.',
    }).catch(() => {});

    return { recoveryCodes };
  }

  static async disableMfa(userId) {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: false,
          mfaSecret: null,
        },
      }),
      prisma.mfaRecoveryCode.deleteMany({ where: { userId } }),
    ]);

    await ActivityLogService.log({
      userId,
      action: 'MFA_DISABLED',
      description: 'Two-factor authentication has been disabled',
    });

    await AuditService.log({
      userId,
      action: AuditAction.UPDATE_PROFILE,
      details: { action: 'mfa_disabled' },
    });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
    await EmailService.bestEffort('mfa-disabled alert', () =>
      EmailService.sendMfaAlert(user?.email || '', false, userId),
    );
    await NotificationService.create(userId, {
      type: 'mfa_disabled',
      title: 'Two-Factor Authentication Disabled',
      body: 'Two-factor authentication has been disabled on your account.',
    }).catch(() => {});

    return { success: true };
  }

  static async finalizePasskeyLogin(
    userId,
    deviceInfo,
    sessionId,
    rememberMe = false,
  ) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: withRoleAssignments(SAFE_USER_FIELDS),
    });

    if (!user) throw new Error('User not found');

    const accessToken = await generateAccessToken({
      userId: user.id,
      ...AuthService.tokenRoleClaims(user),
      sessionId,
    });
    const refreshToken = await generateRefreshToken(
      { userId: user.id },
      refreshTokenTtl(rememberMe),
    );
    let isNew = true;
    let os = 'Unknown';
    let browser = 'Unknown';

    try {
      const deviceResult = await DeviceService.trackDevice(user.id, deviceInfo);
      if (deviceResult && deviceResult.isNew !== undefined) {
        isNew = deviceResult.isNew;
      }
      const uaResult = DeviceService.parseUA(deviceInfo.ua || '');
      if (uaResult?.os) {
        os = uaResult.os;
      }
      if (uaResult?.browser) {
        browser = uaResult.browser;
      }
    } catch (error) {
      logger.warn('Device tracking/parsing failed, continuing without it', {
        error: error.message,
      });
    }

    const location = await GeoService.getLocation(deviceInfo.ip || '');

    // Only alert if this is a newly recognized device/browser
    if (isNew) {
      await EmailService.bestEffort('new-login alert', () =>
        EmailService.sendNewLoginAlert(
          user.email,
          {
            ip: deviceInfo.ip,
            os,
            browser,
            location,
          },
          user.id,
        ),
      );
      await AuthService.sendPushNotification(
        user.id,
        'New Login Detected',
        `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
      );
      await NotificationService.create(user.id, {
        type: 'new_login',
        title: 'New Login Detected',
        body: `A new device signed in to your account from ${location?.city || 'an unknown location'}.`,
        metadata: { ip: deviceInfo.ip },
      }).catch(() => {});
    }

    // Clean up any existing sessions for this device before creating a new one
    await AuthService.cleanupExistingSessionsForDevice(
      user.id,
      deviceInfo.fingerprint,
    );

    const refreshExpiresAt = sessionExpiresAt(rememberMe);

    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: refreshExpiresAt,
        ipAddress: deviceInfo.ip,
        userAgent: deviceInfo.ua,
        fingerprint: deviceInfo.fingerprint,
        rememberMe,
      },
    });

    await ActivityLogService.log({
      userId: user.id,
      action: 'LOGIN_SUCCESS',
      description: 'Successfully logged in with Passkey',
      ipAddress: deviceInfo.ip,
      userAgent: deviceInfo.ua,
    });

    // O-4: the deadline the cookie must be written against.
    return {
      accessToken,
      refreshToken,
      rememberMe,
      sessionExpiresAt: refreshExpiresAt,
    };
  }

  static async cleanupExistingSession(userId, fingerprint) {
    if (!fingerprint) return;

    // Find existing sessions with the same fingerprint
    const existingSessions = await prisma.refreshToken.findMany({
      where: { userId, fingerprint },
    });

    if (existingSessions.length > 0) {
      logger.info(
        `Cleaning up ${existingSessions.length} existing session(s) for fingerprint ${fingerprint}`,
      );
      await prisma.refreshToken.deleteMany({
        where: { id: { in: existingSessions.map((session) => session.id) } },
      });
    }
  }
}
