import { Router } from 'express';
import { config } from '../../../core/config/index.js';
import { UnauthorizedError } from '../../../core/errors/errors.js';
import { authenticate } from '../../../core/middlewares/auth.middleware.js';
import { authActionLimiter } from '../../../core/middlewares/distributed-limiter.middleware.js';
import {
  authLimiter,
  forgotPasswordLimiter,
  invitationCompletionLimiter,
  logoutLimiter,
  mfaDisableLimiter,
  mfaSetupLimiter,
  recoveryRequestLimiter,
  recoveryVerifyLimiter,
  refreshLimiter,
  resetPasswordLimiter,
  suspensionAppealGrantReadLimiter,
  suspensionAppealLimiter,
  verifyEmailLimiter,
} from '../../../core/middlewares/rate-limit.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { AuthController } from '../controllers/auth.controller.js';
import { DeviceController } from '../controllers/device.controller.js';
import { SuspensionAppealController } from '../controllers/suspension-appeal.controller.js';
import {
  checkBreachSchema,
  completeInvitationSchema,
  completeMfaSchema,
  deleteDeviceSchema,
  deleteSessionSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  invitationStatusSchema,
  loginSchema,
  mfaRecoveryEmailSchema,
  mfaRecoveryVerifySchema,
  passkeyLoginOptionsSchema,
  passkeyLoginVerifySchema,
  passkeyRegistrationVerifySchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  refreshTokenSchema,
  resetPasswordSchema,
  studentLoginSchema,
  studentSetupSchema,
  verifyEmailSchema,
} from '../schemas/auth.schemas.js';
import {
  suspensionAppealGrantSchema,
  suspensionAppealTokenSchema,
} from '../schemas/suspension-appeal.schemas.js';

const router = Router();

// CSRF Handshake Endpoint
router.get(
  '/csrf',
  (req, _res, next) => {
    const actionSecret = req.headers['x-action-secret'];
    if (!actionSecret || actionSecret !== config.internalActionSecret) {
      return next(new UnauthorizedError('Invalid internal action secret'));
    }
    next();
  },
  (_req, res) => {
    res.json({
      status: 'success',
      csrfToken: res.getHeader('x-csrf-token') || '',
    });
  },
);

router.post('/login', authLimiter, validate(loginSchema), AuthController.login);

// Student first login (owner-approved temporary-credential workflow).
//
// Separate from `/login` because the identifier is a `studentNumber`, not an
// email, and because success yields a single-purpose setup token rather than a
// session. `/login` is deliberately untouched, so teacher, administrator and
// ordinary USER behaviour is unchanged. Both routes are rate limited by the same
// `authLimiter` as `/login`: an unauthenticated endpoint that verifies a secret
// must not be cheaper to brute force than the main one.
router.post(
  '/student-login',
  authLimiter,
  validate(studentLoginSchema),
  AuthController.studentLogin,
);
router.post(
  '/student-setup',
  authLimiter,
  validate(studentSetupSchema),
  AuthController.completeStudentSetup,
);
router.post(
  '/google',
  authLimiter,
  validate(googleLoginSchema),
  AuthController.googleLogin,
);
router.post(
  '/refresh',
  refreshLimiter,
  validate(refreshTokenSchema),
  AuthController.refresh,
);
router.post('/logout', logoutLimiter, AuthController.logout);
router.post(
  '/verify-email',
  verifyEmailLimiter,
  validate(verifyEmailSchema),
  AuthController.verifyEmail,
);
// Public, no-session appeal-link flow. The read is non-consuming so mail
// scanners cannot burn a link; only the explicit exchange removes it.
router.post(
  '/suspension-appeal/status',
  suspensionAppealLimiter,
  validate(suspensionAppealTokenSchema),
  SuspensionAppealController.inspect,
);
router.post(
  '/suspension-appeal/confirm',
  suspensionAppealLimiter,
  validate(suspensionAppealTokenSchema),
  SuspensionAppealController.exchange,
);
router.post(
  '/suspension-appeal/grant-status',
  suspensionAppealGrantReadLimiter,
  validate(suspensionAppealGrantSchema),
  SuspensionAppealController.validateGrant,
);
// The two password-reset routes used to share one limiter instance, and therefore
// one 3-per-hour counter and one store namespace: a request to either endpoint
// consumed the other's quota, and a rejected request (bad body, or a password the
// breach check refuses after the limiter has already counted it) consumed it too.
// They now have independent instances with independent namespaces, each keyed on
// the resource it protects — the account for the request, the token for the
// completion — rather than on an address every caller shares.
router.post(
  '/forgot-password',
  // Per-client budget first, then the account ceiling. The order matters: a
  // caller already over its own budget must not spend the named account's
  // three-per-hour allowance on requests it was going to be refused anyway.
  authActionLimiter,
  forgotPasswordLimiter,
  validate(forgotPasswordSchema),
  AuthController.forgotPassword,
);
router.post(
  '/reset-password',
  authActionLimiter,
  resetPasswordLimiter,
  validate(resetPasswordSchema),
  AuthController.resetPassword,
);
router.post(
  '/check-breach',
  authLimiter,
  validate(checkBreachSchema),
  AuthController.checkBreach,
);
router.get('/session-status', authenticate, AuthController.sessionStatus);

// Device Management
router.get('/devices', authenticate, DeviceController.list);
router.delete('/devices', authenticate, DeviceController.revokeOthers);
router.delete(
  '/devices/:id',
  authenticate,
  validate(deleteDeviceSchema),
  DeviceController.revoke,
);

// Multi-Factor Authentication
router.post(
  '/mfa/recovery/email',
  recoveryRequestLimiter,
  validate(mfaRecoveryEmailSchema),
  AuthController.requestMfaEmailRecovery,
);
router.post(
  '/mfa/recovery/verify',
  recoveryVerifyLimiter,
  validate(mfaRecoveryVerifySchema),
  AuthController.verifyMfaRecoveryToken,
);
router.post(
  '/mfa/push/subscribe',
  authenticate,
  validate(pushSubscribeSchema),
  AuthController.subscribePush,
);
// Same guards as the POST: a session is required, and the global CSRF
// middleware already covers DELETE.
router.delete(
  '/mfa/push/subscribe',
  authenticate,
  validate(pushUnsubscribeSchema),
  AuthController.unsubscribePush,
);
router.post(
  '/mfa/verify',
  authLimiter,
  validate(completeMfaSchema),
  AuthController.completeMfaChallenge,
);
router.post(
  '/mfa/setup',
  authenticate,
  mfaSetupLimiter,
  AuthController.setupMfa,
);
router.post(
  '/mfa/verify-setup',
  authenticate,
  mfaSetupLimiter,
  AuthController.verifyMfaSetup,
);
router.delete(
  '/mfa',
  authenticate,
  mfaDisableLimiter,
  AuthController.disableMfa,
);

// Passkeys (WebAuthn)
router.get('/passkeys', authenticate, AuthController.listPasskeys);
router.delete('/passkeys/:id', authenticate, AuthController.deletePasskey);
router.post(
  '/passkeys/register/options',
  authenticate,
  mfaSetupLimiter,
  AuthController.generatePasskeyRegistration,
);
router.post(
  '/passkeys/register/verify',
  authenticate,
  mfaSetupLimiter,
  validate(passkeyRegistrationVerifySchema),
  AuthController.verifyPasskeyRegistration,
);
router.post(
  '/passkeys/login/options',
  authLimiter,
  validate(passkeyLoginOptionsSchema),
  AuthController.generatePasskeyLogin,
);
router.post(
  '/passkeys/login/verify',
  authLimiter,
  validate(passkeyLoginVerifySchema),
  AuthController.verifyPasskeyLogin,
);

// Session Management
router.get('/sessions', authenticate, AuthController.listSessions);
router.delete('/sessions', authenticate, AuthController.revokeAllOtherSessions);
router.delete(
  '/sessions/:id',
  authenticate,
  validate(deleteSessionSchema),
  AuthController.revokeSession,
);

// Team Invitation Acceptance
// Authenticated: links an existing account to the invitation's role.
router.post('/invites/accept', authenticate, AuthController.acceptInvitation);

// Public: first-time invitees have no session yet. Completion is the only
// account-creating path, so it is rate limited; the status lookup is read-only
// and deliberately unlimited, because the page reloads it on every visit and a
// shared egress address would otherwise exhaust the bucket.
//
// The limiter is `invitationCompletionLimiter`, not `authLimiter`: the Next.js
// server is the only caller Express ever sees, so an address-keyed limiter
// would be one platform-wide bucket. It partitions by invitation instead. Both
// routes are CSRF-protected by the global mutation middleware.
router.post(
  '/invites/status',
  validate(invitationStatusSchema),
  AuthController.getInvitationStatus,
);
router.post(
  '/invites/complete',
  invitationCompletionLimiter,
  validate(completeInvitationSchema),
  AuthController.completeInvitation,
);

export default router;
