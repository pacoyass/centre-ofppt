import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  comparePassword,
  generateSetupToken,
  hashPassword,
  verifySetupToken,
} from '../../../core/utils/auth.js';
import { assertPasswordNotBreached } from '../../../core/utils/password-policy.js';
import {
  isPlaceholderEmail,
  normalizeStudentNumber,
} from '../../academics/services/student.service.js';
import {
  LOCK_TIME_MINUTES,
  LOCK_TIME_MS,
  MAX_FAILED_ATTEMPTS,
} from './auth.service.js';

/**
 * The minimum authentication integration for owner-approved temporary
 * credentials.
 *
 * ## Why this is not part of `AuthService.login`
 * `POST /api/auth/login` authenticates by email and must keep behaving exactly
 * as it does today for teachers, administrators and every ordinary `USER`
 * account. A student signs in with a `studentNumber`, and a successful
 * temporary-credential check must **not** produce a session — so the two flows
 * have genuinely different contracts and live on different endpoints.
 *
 * ## Why setup cannot be skipped
 * `login` returns a PASETO token carrying `purpose: 'student_setup'` and **no
 * `sessionId`**. `authenticate` rejects any token without a session binding
 * with `AUTH_NO_SESSION` (C-10), so a student holding only a setup token cannot
 * reach a single protected route. The guarantee is structural rather than a
 * policy check that a future route could forget to apply.
 *
 * ## Why the temporary credential dies
 * `users.temporaryPasswordHash` is the pending marker. Completion sets it to
 * `NULL`, so the credential stops verifying immediately and a replayed setup
 * token fails on state rather than on a token blacklist. BR-3.22 forbids a
 * `mustSetPassword` column, and none is introduced here.
 */
export class StudentCredentialService {
  /**
   * First login with the temporary credential.
   *
   * @param {object} params
   * @param {string} params.studentNumber
   * @param {string} params.temporaryPassword
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<object>} a setup token, never a session
   */
  static async login({ studentNumber, temporaryPassword, actor } = {}) {
    const normalized = normalizeStudentNumber(studentNumber);

    const profile = await prisma.studentProfile.findFirst({
      where: { studentNumberNormalized: normalized },
      include: { user: true },
    });

    const user = profile?.user ?? null;

    const auditFailure = async (reason, details = {}) => {
      await AuditService.log({
        userId: user?.id ?? null,
        action: AuditAction.LOGIN_FAILURE,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        details: {
          scope: 'student_temporary_credential',
          reason,
          studentProfileId: profile?.id ?? null,
          ...details,
        },
      });
    };

    // An unknown number and a wrong password answer identically, so the endpoint
    // cannot be used to discover which student numbers exist.
    if (!user) {
      await auditFailure('Student number not found');
      throw new UnauthorizedError('Invalid credentials');
    }

    if (user.deletedAt) {
      await auditFailure('Account deleted');
      throw new UnauthorizedError('Invalid credentials');
    }

    if (!user.isActive) {
      await auditFailure('Account inactive');
      throw new ForbiddenError('Account is inactive.');
    }

    if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
      await auditFailure('Account locked');
      throw new ForbiddenError('Account locked. Try again later.');
    }

    // No temporary credential on file: setup already completed, or the account
    // was never provisioned this way. Both are the same answer to the caller.
    if (!user.temporaryPasswordHash) {
      await auditFailure('No temporary credential on file');
      throw new UnauthorizedError('Invalid credentials');
    }

    const matches = await comparePassword(
      temporaryPassword,
      user.temporaryPasswordHash,
    );

    if (!matches) {
      const attempts = (user.failedLoginAttempts ?? 0) + 1;
      const isLocking = attempts >= MAX_FAILED_ATTEMPTS;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginAttempts: isLocking ? 0 : attempts,
          lockUntil: isLocking ? new Date(Date.now() + LOCK_TIME_MS) : null,
        },
      });

      await auditFailure('Invalid temporary password', {
        remainingAttempts: Math.max(MAX_FAILED_ATTEMPTS - attempts, 0),
      });

      if (isLocking) {
        throw new ForbiddenError(
          `Maximum login attempts reached. Account locked for ${LOCK_TIME_MINUTES} minutes.`,
        );
      }

      throw new UnauthorizedError(
        `Invalid credentials. ${MAX_FAILED_ATTEMPTS - attempts} attempts remaining.`,
      );
    }

    // Successful temporary-credential check. The counter is cleared so the
    // genuine student is not penalised for earlier typos, and a setup token is
    // issued instead of a session.
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: 0,
        lockUntil: null,
      },
    });

    return {
      setupToken: await generateSetupToken(user.id),
      setupRequired: true,
      studentNumber: profile.studentNumber,
      requiresEmail: isPlaceholderEmail(user.email),
    };
  }

  /**
   * Completes mandatory setup: a permanent password, plus an email address when
   * the account has none on file.
   *
   * @param {object} params
   * @param {string} params.setupToken
   * @param {string} params.password
   * @param {string} [params.email]
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<{ userId: string, email: string }>}
   */
  static async completeSetup({ setupToken, password, email, actor } = {}) {
    const { userId } = await verifySetupToken(setupToken);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { studentProfile: true },
    });

    if (!user || user.deletedAt) {
      throw new UnauthorizedError(
        'Invalid or expired setup token',
        'AUTH_INVALID',
      );
    }

    // State-bound single use: once the hash is cleared a replay lands here.
    if (!user.temporaryPasswordHash) {
      throw new ConflictError(
        'Account setup has already been completed',
        'SETUP_ALREADY_COMPLETED',
      );
    }

    const suppliedEmail = email ? String(email).trim().toLowerCase() : null;
    const needsEmail = isPlaceholderEmail(user.email);

    // The owner contract: an account created without an address must obtain one
    // before setup can finish. An account that already has one keeps it.
    if (needsEmail && !suppliedEmail) {
      throw new BadRequestError(
        'An email address is required to finish setting up this account',
      );
    }

    if (suppliedEmail && isPlaceholderEmail(suppliedEmail)) {
      throw new BadRequestError('Enter a valid email address');
    }

    if (suppliedEmail && suppliedEmail !== user.email) {
      const existing = await prisma.user.findFirst({
        where: { email: suppliedEmail },
        select: { id: true },
      });

      if (existing && existing.id !== user.id) {
        throw new ConflictError(
          'A user with this email already exists',
          'STUDENT_EMAIL_TAKEN',
        );
      }
    }

    // Same blocking breach control as the reset flow. The setup token is
    // state-bound (it dies with `temporaryPasswordHash`), so a rejection here
    // changes nothing and the student can retry immediately.
    await assertPasswordNotBreached(password);

    // Hashed before the write, like every other password path in the project.
    const passwordHash = await hashPassword(password);

    let updated;

    try {
      updated = await prisma.user.update({
        where: { id: user.id },
        data: {
          password: passwordHash,
          // Permanent invalidation of the temporary credential.
          temporaryPasswordHash: null,
          failedLoginAttempts: 0,
          lockUntil: null,
          ...(suppliedEmail ? { email: suppliedEmail } : {}),
        },
      });
    } catch (error) {
      // The pre-check above cannot be atomic with the write, so a concurrent
      // account taking the same address would otherwise surface as a 500. The
      // only unique column this statement can violate is `email` (the `id` is
      // unchanged and the primary key), so any unique-constraint violation here
      // *is* the email conflict. Prisma reports it as `P2002` — translated
      // rather than swallowed, and the transaction leaves the placeholder and
      // the temporary credential untouched.
      if (error?.code === 'P2002' && suppliedEmail) {
        throw new ConflictError(
          'A user with this email already exists',
          'STUDENT_EMAIL_TAKEN',
        );
      }

      throw error;
    }

    await AuditService.log({
      userId: user.id,
      action: AuditAction.STUDENT_SETUP_COMPLETED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      // Which profile was activated and whether an address was added — never
      // the password, and never the address itself.
      details: {
        studentProfileId: user.studentProfile?.id ?? null,
        emailProvidedAtSetup: Boolean(suppliedEmail),
      },
    });

    return { userId: updated.id, email: updated.email };
  }
}
