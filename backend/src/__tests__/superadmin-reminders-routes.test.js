import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The two administrative reminder endpoints.
 *
 * `POST /api/superadmin/users/:id/resend-verification`
 * `POST /api/superadmin/users/:id/mfa-reminder`
 *
 * The route file, `authenticate`, `authorize('SUPERADMIN')`, the actor limiter,
 * `validate` and the error handler are all the **real** modules: only the token
 * verification, the session row, the role lookup and the reminder service are
 * stubbed. So the 401/403/409/429/503 outcomes are produced by production code,
 * and the middleware order under test is the order that ships.
 */
const { prismaMock } = vi.hoisted(() => ({
  prismaMock: { refreshToken: { findUnique: vi.fn() } },
}));

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

vi.mock('../core/utils/auth.js', async (importOriginal) => ({
  ...(await importOriginal()),
  verifyAccessToken: vi.fn(),
}));

vi.mock('../core/security/role-assignment-loader.js', () => ({
  findUserWithRoleAssignments: vi.fn(),
}));

// The service is stubbed so the route contract can be asserted on its own: the
// business rules are covered by `platform-reminders.service.test.js`.
vi.mock('../modules/auth/services/platform-reminders.service.js', () => ({
  PlatformRemindersService: {
    resendVerificationEmail: vi.fn(),
    sendMfaReminder: vi.fn(),
  },
}));

const { AppError, ConflictError } = await import('../core/errors/errors.js');
const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);
const { findUserWithRoleAssignments } = await import(
  '../core/security/role-assignment-loader.js'
);
const { verifyAccessToken } = await import('../core/utils/auth.js');
const { default: superadminRoutes } = await import(
  '../modules/auth/routes/superadmin.routes.js'
);
const { PlatformRemindersService } = await import(
  '../modules/auth/services/platform-reminders.service.js'
);

const VERIFY = '/api/superadmin/users/u-9/resend-verification';
const MFA = '/api/superadmin/users/u-9/mfa-reminder';

function createApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/superadmin', superadminRoutes);
  app.use(errorHandler);
  return app;
}

const app = createApp();

/**
 * Drives the real `authenticate` middleware.
 *
 * `userId` is a parameter so a test can give itself a fresh limiter bucket: the
 * limiter is keyed on the actor, and its store is per limiter instance, not per
 * request. Two tests sharing one id would share one allowance.
 */
function authenticateAs({ roles = ['SUPERADMIN'], userId = 'sa-1' } = {}) {
  verifyAccessToken.mockResolvedValue({
    userId,
    sessionId: 's-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  prismaMock.refreshToken.findUnique.mockResolvedValue({
    id: 's-1',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  findUserWithRoleAssignments.mockResolvedValue({
    id: userId,
    name: 'Actor',
    email: 'actor@example.test',
    isActive: true,
    deletedAt: null,
    mfaRecoveryPending: false,
    roleAssignments: roles.map((name, index) => ({
      role: { id: `role-${index}`, name, permissions: [] },
    })),
  });
  return 'access-token';
}

/** A POST that is authenticated as the given roles. */
const post = (
  path,
  { roles = ['SUPERADMIN'], userId = 'sa-1', token } = {},
) => {
  const bearer = token ?? authenticateAs({ roles, userId });
  return request(app).post(path).set('Authorization', `Bearer ${bearer}`);
};

beforeEach(() => {
  vi.clearAllMocks();
  PlatformRemindersService.resendVerificationEmail.mockResolvedValue({
    success: true,
    message: 'Verification email queued for delivery.',
  });
  PlatformRemindersService.sendMfaReminder.mockResolvedValue({
    success: true,
    message: 'Two-factor reminder queued for delivery.',
  });
});

describe('both reminder endpoints are registered as POST', () => {
  it('serves POST on the verification path', async () => {
    const res = await post(VERIFY);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'success',
      message: 'Verification email queued for delivery.',
    });
  });

  it('serves POST on the reminder path', async () => {
    const res = await post(MFA);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'success',
      message: 'Two-factor reminder queued for delivery.',
    });
  });

  it('does not answer GET on either path', async () => {
    // A GET would be reachable by anything that follows a link, and this call
    // emails somebody.
    const bearer = authenticateAs();

    for (const path of [VERIFY, MFA]) {
      const res = await request(app)
        .get(path)
        .set('Authorization', `Bearer ${bearer}`);
      expect(res.status, path).toBe(404);
    }
  });
});

describe('authorization runs before the controller', () => {
  it('rejects an unauthenticated request', async () => {
    for (const path of [VERIFY, MFA]) {
      const res = await request(app).post(path);
      expect(res.status, path).toBe(401);
    }
    expect(
      PlatformRemindersService.resendVerificationEmail,
    ).not.toHaveBeenCalled();
    expect(PlatformRemindersService.sendMfaReminder).not.toHaveBeenCalled();
  });

  it('rejects an ADMIN actor', async () => {
    for (const path of [VERIFY, MFA]) {
      const res = await post(path, { roles: ['ADMIN'], userId: 'admin-1' });
      expect(res.status, path).toBe(403);
    }
    expect(
      PlatformRemindersService.resendVerificationEmail,
    ).not.toHaveBeenCalled();
    expect(PlatformRemindersService.sendMfaReminder).not.toHaveBeenCalled();
  });

  it('leaves the existing user-management routes registered and guarded', async () => {
    // `DELETE /users/:id` predates this change. A 401 (rather than a 404) means
    // the route is still matched and still sits behind `authenticate`.
    const res = await request(app).delete('/api/superadmin/users/u-9');

    expect(res.status).toBe(401);
  });
});

describe('the controller hands the service the target and the actor', () => {
  it('passes the path id and the authenticated actor', async () => {
    await post(VERIFY, { userId: 'sa-verify' });

    expect(
      PlatformRemindersService.resendVerificationEmail,
    ).toHaveBeenCalledTimes(1);
    const [targetId, actor] =
      PlatformRemindersService.resendVerificationEmail.mock.calls[0];

    expect(targetId).toBe('u-9');
    // The shape the service reads: `toRoleNames(actor)` needs `roles`, and the
    // audit row needs `userId`.
    expect(actor.userId).toBe('sa-verify');
    expect(actor.roles).toContain('SUPERADMIN');
  });

  it('passes the same shape to the reminder method', async () => {
    await post(MFA, { userId: 'sa-mfa' });

    const [targetId, actor] =
      PlatformRemindersService.sendMfaReminder.mock.calls[0];
    expect(targetId).toBe('u-9');
    expect(actor.userId).toBe('sa-mfa');
    expect(actor.roles).toContain('SUPERADMIN');
  });

  it('does not repeat the service business rules', async () => {
    // One call per request: no extra target lookup, no pre-emptive cooldown or
    // authorization check in the controller.
    await post(VERIFY, { userId: 'sa-once' });

    expect(
      PlatformRemindersService.resendVerificationEmail,
    ).toHaveBeenCalledTimes(1);
    expect(PlatformRemindersService.sendMfaReminder).not.toHaveBeenCalled();
  });
});

describe('service errors keep their status and contract', () => {
  it.each([
    [
      new ConflictError('That email address is already verified'),
      409,
      'CONFLICT',
    ],
    [
      new AppError('Notifications are temporarily unavailable.', 503),
      503,
      'SERVICE_UNAVAILABLE',
    ],
    [
      new AppError('That account was already sent this reminder.', 429),
      429,
      'RATE_LIMITED',
    ],
  ])('maps %# to its status', async (error, status, code) => {
    PlatformRemindersService.resendVerificationEmail.mockRejectedValue(error);

    const res = await post(VERIFY, { userId: `sa-err-${status}` });

    expect(res.status).toBe(status);
    expect(res.body).toMatchObject({ status: 'error', code });
    expect(res.body.requestId).toBeDefined();
  });

  it('masks anything else as a generic 500', async () => {
    PlatformRemindersService.sendMfaReminder.mockRejectedValue(
      new Error('driver exploded'),
    );

    const res = await post(MFA, { userId: 'sa-err-500' });

    expect(res.status).toBe(500);
    expect(res.body.code).toBe('INTERNAL_ERROR');
    expect(res.body.message).not.toContain('driver exploded');
  });
});

describe('nothing sensitive comes back', () => {
  it('returns the message only', async () => {
    const res = await post(VERIFY, { userId: 'sa-clean' });

    expect(Object.keys(res.body).sort()).toEqual(['message', 'status']);
    const body = JSON.stringify(res.body);
    expect(body).not.toMatch(/token/i);
    expect(body).not.toMatch(/verify-email\?/);
    expect(body).not.toMatch(/jobId|job_id/i);
    expect(body).not.toContain('u-9');
  });
});

describe('the actor limiter bounds the operator, not the account', () => {
  const LIMIT = 30;

  it('allows the limit and refuses the request after it', async () => {
    const userId = 'sa-burst';

    for (let attempt = 0; attempt < LIMIT; attempt += 1) {
      const res = await post(MFA, { userId });
      expect(res.status, `attempt ${attempt + 1}`).toBe(200);
    }

    const refused = await post(MFA, { userId });
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('RATE_LIMITED');
    // Refused before the controller, so the service was never reached.
    expect(PlatformRemindersService.sendMfaReminder).toHaveBeenCalledTimes(
      LIMIT,
    );
  });

  it('gives each operator an allowance, for the same target account', async () => {
    // Both requests name `u-9`: what separates them is the actor, which is what
    // proves the bucket is the operator and not the account being reminded.
    const spent = 'sa-spent';
    for (let attempt = 0; attempt < LIMIT; attempt += 1) {
      await post(VERIFY, { userId: spent });
    }
    expect((await post(VERIFY, { userId: spent })).status).toBe(429);

    const fresh = await post(VERIFY, { userId: 'sa-fresh' });
    expect(fresh.status).toBe(200);
  });

  it('protects both endpoints with the same limiter', async () => {
    const userId = 'sa-both';

    for (let attempt = 0; attempt < LIMIT; attempt += 1) {
      await post(VERIFY, { userId });
    }

    // The verification budget is spent; the reminder endpoint shares the bucket.
    expect((await post(MFA, { userId })).status).toBe(429);
  });
});
