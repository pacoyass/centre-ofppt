import { Router } from 'express';
import prisma from '../../../core/config/prisma.js';
import { BadRequestError, NotFoundError } from '../../../core/errors/errors.js';
import { TokenService } from '../../../core/utils/token.service.js';
import { AuthService } from '../services/auth.service.js';
import { sessionCookieAttributes } from '../session-policy.js';

const router = Router();

router.use((_req, _res, next) => {
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.ENABLE_TEST_ROUTES !== 'true'
  ) {
    return next(new NotFoundError('Not found'));
  }
  next();
});

// AA-3: only SHA-256 hashes are persisted, so stored tokens can never be read
// back. These dev-only routes instead ISSUE a fresh token and return the raw
// value at issuance time. The guard above keeps them unavailable outside
// development with ENABLE_TEST_ROUTES explicitly enabled.
router.get('/verification-token/:email', async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { email: req.params.email },
    });
    if (!user) return next(new NotFoundError('User not found'));
    const issued = await TokenService.createVerificationToken(user.id);
    res.json({ token: issued.token, issued: true });
  } catch (error) {
    next(error);
  }
});

router.get('/reset-token/:email', async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { email: req.params.email },
    });
    if (!user) return next(new NotFoundError('User not found'));
    const issued = await TokenService.createPasswordResetToken(user.email);
    res.json({ token: issued.token, issued: true });
  } catch (error) {
    next(error);
  }
});

router.get('/seed', async (_req, res, next) => {
  try {
    const { hashPassword } = await import('../../../core/utils/auth.js');
    const password = 'TestP@ss123!';
    const hashed = await hashPassword(password);

    const superadminRole = await prisma.userRole.upsert({
      where: { name: 'SUPERADMIN' },
      update: {},
      create: { name: 'SUPERADMIN', isSystem: true },
    });
    const userRole = await prisma.userRole.upsert({
      where: { name: 'USER' },
      update: {},
      create: { name: 'USER', isSystem: true },
    });

    const ensureProfile = async (userId) => {
      const exists = await prisma.profile.findUnique({ where: { userId } });
      if (!exists) await prisma.profile.create({ data: { userId } });
    };

    const ensureRole = async (userId, roleId) => {
      await prisma.userRoleAssignment.upsert({
        where: { userId_roleId: { userId, roleId } },
        create: { userId, roleId },
        update: {},
      });
    };

    /**
     * Fixture restoration, not just fixture creation.
     *
     * `update: {}` made seeding *additive*: a journey that changed a fixture
     * password (journey 03) or enrolled MFA and authenticators (journey 02) left
     * that state behind, so any later journey in the same database saw an account
     * that no longer matched the fixture contract. Combined runs therefore failed
     * on tests that passed in isolation. Restoring the credential and MFA fields on
     * every seed makes each journey's `beforeAll` an idempotent reset, so journeys
     * are order-independent without anyone having to delete accounts first.
     */
    const RESTORE_BASE = {
      password: hashed,
      isActive: true,
      emailVerified: new Date(),
      temporaryPasswordHash: null,
      failedLoginAttempts: 0,
      lockUntil: null,
      mfaRecoveryPending: false,
    };

    /** Authenticators and recovery codes are what make MFA state observable. */
    const resetMfaState = async (userId) => {
      await prisma.authenticator.deleteMany({ where: { userId } });
      await prisma.mfaRecoveryCode.deleteMany({ where: { userId } });
    };

    /**
     * Drops grants a previous journey made (TEACHER, ADMIN, …) and re-attaches only
     * the fixture's base role, so no spec inherits another spec's role state — which
     * would otherwise change a redirect target and break boundary assertions.
     */
    const resetAssignments = async (userId, roleId) => {
      await prisma.userRoleAssignment.deleteMany({ where: { userId } });
      await ensureRole(userId, roleId);
    };

    const superadmin = await prisma.user.upsert({
      where: { email: 'e2e-superadmin@test.com' },
      update: { ...RESTORE_BASE, mfaEnabled: false, mfaSecret: null },
      create: {
        email: 'e2e-superadmin@test.com',
        name: 'E2E Superadmin',
        password: hashed,
        isActive: true,
        emailVerified: new Date(),
      },
    });
    await ensureProfile(superadmin.id);
    await resetMfaState(superadmin.id);
    await resetAssignments(superadmin.id, superadminRole.id);

    const regularUser = await prisma.user.upsert({
      where: { email: 'e2e-existing@test.com' },
      update: { ...RESTORE_BASE, mfaEnabled: false, mfaSecret: null },
      create: {
        email: 'e2e-existing@test.com',
        name: 'E2E Existing User',
        password: hashed,
        isActive: true,
        emailVerified: new Date(),
      },
    });
    await ensureProfile(regularUser.id);
    await resetMfaState(regularUser.id);
    await resetAssignments(regularUser.id, userRole.id);

    const mfaUser = await prisma.user.upsert({
      where: { email: 'e2e-mfa@test.com' },
      update: {
        ...RESTORE_BASE,
        mfaEnabled: true,
        mfaSecret: 'TSU5A5HQVARJU7BKIRQ73N372EFIRA6P',
      },
      create: {
        email: 'e2e-mfa@test.com',
        name: 'E2E MFA User',
        password: hashed,
        isActive: true,
        emailVerified: new Date(),
        mfaEnabled: true,
        mfaSecret: 'TSU5A5HQVARJU7BKIRQ73N372EFIRA6P',
      },
    });
    await ensureProfile(mfaUser.id);
    await resetMfaState(mfaUser.id);
    await resetAssignments(mfaUser.id, userRole.id);

    res.json({
      seeded: true,
      users: {
        superadmin: superadmin.email,
        existing: regularUser.email,
        mfa: mfaUser.email,
      },
      password,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/cleanup', async (_req, res, next) => {
  try {
    const emails = [
      'e2e-superadmin@test.com',
      'e2e-existing@test.com',
      'e2e-new-user@test.com',
      'e2e-mfa@test.com',
      'oauth-new-e2e@test.com',
    ];
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);

    await prisma.verificationToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.passwordResetToken.deleteMany({
      where: { email: { in: emails } },
    });
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.authenticator.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.account.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.profile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });

    res.json({ cleaned: true });
  } catch (error) {
    next(error);
  }
});

router.post('/oauth-login', async (req, res, next) => {
  try {
    const { provider, email, name, providerAccountId, rememberMe } = req.body;
    if (!provider || !email || !name || !providerAccountId) {
      return next(
        new BadRequestError(
          'Missing required fields: provider, email, name, providerAccountId',
        ),
      );
    }

    const profile = {
      email,
      name,
      provider,
      providerAccountId,
      picture: null,
      emailVerified: true,
    };

    const deviceInfo = {
      ip: req.ip,
      ua: req.get('User-Agent'),
      fingerprint: req.body.fingerprint || 'test-fingerprint',
    };

    // Dev/test only: public registration is closed, so this route provisions
    // its own fixture rows and then exercises the normal existing-account
    // OAuth login path. AuthService.loginWithOAuth never creates accounts.
    const oauthRole = await prisma.userRole.upsert({
      where: { name: 'USER' },
      update: {},
      create: { name: 'USER', isSystem: true },
    });

    const oauthUser = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        name,
        isActive: true,
        emailVerified: new Date(),
      },
    });

    const oauthProfile = await prisma.profile.findUnique({
      where: { userId: oauthUser.id },
    });
    if (!oauthProfile) {
      await prisma.profile.create({ data: { userId: oauthUser.id } });
    }

    await prisma.userRoleAssignment.upsert({
      where: {
        userId_roleId: { userId: oauthUser.id, roleId: oauthRole.id },
      },
      create: { userId: oauthUser.id, roleId: oauthRole.id },
      update: {},
    });

    await prisma.account.upsert({
      where: {
        provider_providerAccountId: { provider, providerAccountId },
      },
      update: {},
      create: {
        userId: oauthUser.id,
        provider,
        providerAccountId,
        type: 'oauth',
      },
    });

    const result = await AuthService.loginWithOAuth(
      profile,
      deviceInfo,
      !!rememberMe,
    );

    if (result.status === 'mfa_required') {
      return res.json({
        status: 'mfa_required',
        data: { userId: result.userId, message: result.message },
      });
    }

    const { user, accessToken, refreshToken } = result;

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/api/auth/refresh',
      ...sessionCookieAttributes(rememberMe),
    });
    res.cookie('accessToken', accessToken, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      ...sessionCookieAttributes(rememberMe),
    });

    res.json({
      status: 'success',
      data: { user, accessToken, refreshToken, rememberMe },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
