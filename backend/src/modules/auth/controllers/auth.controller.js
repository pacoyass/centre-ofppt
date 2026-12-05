import { v4 as uuidv4 } from 'uuid';
import { config } from '../../../core/config/index.js';
import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  BadRequestError,
  NotFoundError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { checkPasswordBreach } from '../../../core/utils/hibp.service.js';
import { assertPublicHttpUrl } from '../../../core/utils/ssrf-guard.js';
import { AuthService } from '../services/auth.service.js';
import { InvitationService } from '../services/invitation.service.js';
import { MfaService } from '../services/mfa.service.js';
import { OAuthService } from '../services/oauth.service.js';
import { PasskeyService } from '../services/passkey.service.js';
import { StudentCredentialService } from '../services/student-credential.service.js';
import { sessionCookieAttributes } from '../session-policy.js';

export class AuthController {
  static getCookieOptions(rememberMe = false) {
    return {
      httpOnly: true,
      secure: config.env === 'production',
      sameSite: config.env === 'production' ? 'none' : 'lax',
      // Remembered → persistent cookie for the full 30-day session. Otherwise
      // no `maxAge` at all, which makes it a session cookie the browser drops on
      // close; the server-side session still ends after 12 hours either way.
      ...sessionCookieAttributes(rememberMe),
      path: '/',
    };
  }

  static async login(req, res, next) {
    try {
      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
        fingerprint: req.body.fingerprint,
      };
      const rememberMe = !!req.body.rememberMe;
      const result = await AuthService.login(req.body, deviceInfo, rememberMe);

      if (result.status === 'mfa_required') {
        return res.json({
          status: 'mfa_required',
          data: {
            userId: result.userId,
            mfaChallenge: result.mfaChallenge,
            message: result.message,
          },
        });
      }

      const { user, accessToken, refreshToken, sessionExpiresAt } = result;

      // A-1-g: the full role set is returned; `role` is the primary role.
      const activeRole = user.role || 'USER';

      // C5 / Stage C: the tokens travel in the JSON body only. Next is the sole
      // browser-cookie writer, so no auth cookie is emitted here. These headers
      // never reached the browser anyway — every browser-facing call is made by
      // the Next server, which copied them out of the response.
      res.json({
        status: 'success',
        data: {
          user: { ...user, role: activeRole },
          accessToken,
          refreshToken,
          rememberMe,
          // O-4: the row's absolute deadline, so the caller writes the persistent
          // cookie against it instead of a fresh window.
          sessionExpiresAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async googleLogin(req, res, next) {
    try {
      const { idToken, nonce } = req.body;
      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
        fingerprint: req.body.fingerprint,
      };
      const rememberMe = !!req.body.rememberMe;

      const profile = await OAuthService.verifyGoogleToken(idToken, nonce);
      const result = await AuthService.loginWithOAuth(
        profile,
        deviceInfo,
        rememberMe,
      );

      if (result.status === 'mfa_required') {
        return res.json({
          status: 'mfa_required',
          data: {
            userId: result.userId,
            mfaChallenge: result.mfaChallenge,
            message: result.message,
          },
        });
      }

      const { user, accessToken, refreshToken, sessionExpiresAt } = result;

      // C5 / Stage C: body only; see `login`.
      res.json({
        status: 'success',
        data: { user, accessToken, refreshToken, rememberMe, sessionExpiresAt },
      });
    } catch (error) {
      next(error);
    }
  }

  static async refresh(req, res, next) {
    try {
      // C2: the body is the primary channel; the cookie is the fallback while
      // the frontend still sets it. `refreshTokenSchema` already accepts the
      // field, so an older caller that sends only the cookie is unaffected.
      const token = req.body?.refreshToken || req.cookies.refreshToken;
      if (!token) {
        throw new AppError(
          'No refresh token found. Please sign in again.',
          401,
        );
      }

      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
        fingerprint: req.body.fingerprint || req.headers['x-fingerprint'],
      };

      const mode = req.body.mode; // 'rotate' (default) or 'access_only'

      let result;
      if (mode === 'access_only') {
        result = await AuthService.refreshAccessOnly(token, deviceInfo);
      } else {
        result = await AuthService.refresh(token, deviceInfo);
      }

      const { accessToken, refreshToken, rememberMe, user, sessionExpiresAt } =
        result;

      // C5 / Stage C: body only; the caller writes the rotated cookies from this
      // response (`proxy.js` for a middleware refresh, `session.js` otherwise).
      res.json({
        status: 'success',
        data: {
          accessToken,
          refreshToken,
          rememberMe,
          user,
          sessionExpiresAt,
        },
      });
    } catch (error) {
      // The caller owns cookie clearing too, so a failed refresh does not reach
      // into the browser's jar from here.
      next(error);
    }
  }

  static async logout(req, res, next) {
    try {
      // C2: see `refresh`. Logout has no validation middleware, so a caller that
      // sends neither channel is still answered with a plain success below.
      const token = req.body?.refreshToken || req.cookies.refreshToken;
      if (token) {
        const deviceInfo = {
          ip: req.ip,
          ua: req.get('User-Agent'),
        };
        await AuthService.logout(token, deviceInfo);
      }

      // C5 / Stage C: the caller clears the cookies (`deleteSession`), so this
      // handler emits none — on the success path and on the failure path alike.
      res.json({ status: 'success', message: 'Logged out successfully' });
    } catch (error) {
      next(error);
    }
  }

  static async verifyEmail(req, res, next) {
    try {
      const { token } = req.body;
      const result = await AuthService.verifyEmail(token);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  static async forgotPassword(req, res, next) {
    try {
      const { email } = req.body;
      const result = await AuthService.forgotPassword(email);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  /**
   * `POST /api/auth/student-login` — first login with the temporary credential.
   *
   * Returns a setup token and no session: no cookie is set and no refresh token
   * is issued, because mandatory setup is not yet complete. The token carries
   * `purpose: 'student_setup'` and no `sessionId`, so `authenticate` refuses it
   * on every protected route.
   */
  static async studentLogin(req, res, next) {
    try {
      const result = await StudentCredentialService.login({
        studentNumber: req.body.studentNumber,
        temporaryPassword: req.body.temporaryPassword,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'setup_required',
        data: result,
      });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/auth/student-setup` — finish mandatory setup.
   *
   * Sets the permanent password and, when the account has none, the email
   * address. The temporary credential is invalidated by the same write, so this
   * endpoint succeeds exactly once per provisioned student.
   */
  static async completeStudentSetup(req, res, next) {
    try {
      const result = await StudentCredentialService.completeSetup({
        setupToken: req.body.setupToken,
        password: req.body.password,
        email: req.body.email,
        actor: {
          ipAddress: req.ip,
          userAgent: req.get('user-agent'),
        },
      });

      return res.json({
        status: 'success',
        data: {
          message:
            'Setup complete. Sign in with your email address and new password.',
          email: result.email,
        },
      });
    } catch (error) {
      return next(error);
    }
  }

  static async resetPassword(req, res, next) {
    try {
      const { token, password } = req.body;
      const result = await AuthService.resetPassword(token, { password });
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  static async sessionStatus(req, res, next) {
    try {
      // Fetch user details including global role
      // An allow-list `select`: the password hash and the MFA secrets are never
      // read on this path.
      const userWithRole = await prisma.user.findUnique({
        where: { id: req.user.userId },
        select: { mfaEnabled: true, mfaRecoveryPending: true },
      });

      if (!userWithRole) {
        throw new AppError('User not found', 404);
      }

      const activeRole = req.user.role || 'USER';

      res.json({
        status: 'success',
        data: {
          user: {
            ...req.user,
            role: activeRole,
            roles: req.user.roles || [activeRole],
            permissions: req.user.permissions || [],
            mfaEnabled: userWithRole.mfaEnabled || false,
            mfaRecoveryPending: userWithRole.mfaRecoveryPending || false,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async completeMfaChallenge(req, res, next) {
    try {
      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
        fingerprint: req.body.fingerprint,
      };
      const { userId, token, recoveryCode, rememberMe, mfaChallenge } =
        req.body;
      const result = await AuthService.verifyMfa(
        userId,
        { token, recoveryCode, rememberMe, mfaChallenge },
        deviceInfo,
      );

      // C5 / Stage C: body only; the caller writes both cookies from this
      // response. The old code emitted only `refreshToken` here, which meant the
      // browser's `accessToken` came from the response body alone.
      res.json({
        status: 'success',
        data: { ...result, rememberMe: !!req.body.rememberMe },
      });
    } catch (error) {
      next(error);
    }
  }

  static async requestMfaEmailRecovery(req, res, next) {
    try {
      const { userId } = req.body;
      if (!userId) throw new AppError('UserId is required', 400);

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, mfaEnabled: true },
      });

      // Do not disclose whether an account exists or whether MFA is enabled.
      if (!user?.mfaEnabled) {
        return res.json({
          status: 'success',
          message:
            'If the account is eligible, a recovery email has been sent.',
        });
      }

      await MfaService.requestEmailRecovery(user, req);

      await AuditService.log({
        userId: user.id,
        action: AuditAction.SECURITY_UPDATE,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent'),
        details: { reason: 'MFA recovery email requested' },
      });

      res.json({ status: 'success', message: 'Recovery email sent.' });
    } catch (error) {
      next(error);
    }
  }

  static async verifyMfaRecoveryToken(req, res, next) {
    try {
      const { userId, token } = req.body;
      if (!userId || !token)
        throw new AppError('Missing verification parameters', 400);

      const isValid = await MfaService.verifyEmailRecovery(userId, token);
      if (!isValid)
        throw new AppError('Invalid or expired recovery token', 400);

      // Disable MFA for the user to force a reset
      await prisma.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: false,
          mfaSecret: null,
        },
      });

      // Wipe their WebAuthn Authenticators so they must re-register
      await prisma.authenticator.deleteMany({ where: { userId } });

      // Send confirmation email
      const user = await prisma.user.findUnique({ where: { id: userId } });
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
          <h2>Nexus Validation Protocol: MFA Reset</h2>
          <p>Your Multi-Factor Authentication settings have been completely reset following a successful recovery request.</p>
          <p><strong>You can now log in using just your password.</strong></p>
          <p>Please secure your account immediately by setting up a new Authenticator or Passkey.</p>
        </div>
      `;
      const { sendEmail } = await import('../../../utils/mailer.js'); // In case it's not at top level
      await sendEmail({
        to: user.email,
        subject: 'Nexus CMS - MFA Successfully Reset',
        html,
      });

      await AuditService.log({
        userId: user.id,
        action: AuditAction.SECURITY_UPDATE,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent'),
        details: { reason: 'MFA completely reset via secure recovery link' },
      });

      res.json({
        status: 'success',
        message: 'MFA has been successfully reset. Please log in.',
      });
    } catch (error) {
      next(error);
    }
  }

  static async subscribePush(req, res, next) {
    try {
      const userId = req.user?.userId;
      const { subscription } = req.body;

      if (!userId) throw new AppError('Unauthorized', 401);
      if (!subscription?.endpoint) {
        throw new AppError('Invalid subscription object', 400);
      }

      // SSRF guard: the server POSTs to subscription.endpoint via web-push on
      // every push notification. Endpoints must be public https URLs.
      try {
        await assertPublicHttpUrl(subscription.endpoint, { httpsOnly: true });
      } catch (error) {
        throw new AppError(`Push endpoint rejected: ${error.message}`, 400);
      }

      // `endpoint` is the model's unique column, so it is the `where` criterion.
      await prisma.pushSubscription.upsert({
        where: { endpoint: subscription.endpoint },
        update: {
          userId,
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
        create: {
          userId,
          endpoint: subscription.endpoint,
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
      });

      res.json({ status: 'success', message: 'Push subscription saved' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Removes this browser's push subscription. The browser calls
   * `PushSubscription.unsubscribe()` as well; without this endpoint the row
   * would survive and every later push would fail silently against a dead
   * endpoint.
   *
   * `endpoint` is unique, but the delete stays scoped to the session user so a
   * caller can never remove a subscription it does not own.
   */
  static async unsubscribePush(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);

      const { count } = await prisma.pushSubscription.deleteMany({
        where: { userId, endpoint: req.query.endpoint },
      });

      if (count === 0) {
        throw new AppError('No push subscription found for this endpoint', 404);
      }

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  }

  static async setupMfa(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const result = await AuthService.setupMfa(userId);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async verifyMfaSetup(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const { secret, token } = req.body;
      const result = await AuthService.finalizeMfa(userId, secret, token);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async disableMfa(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const result = await AuthService.disableMfa(userId);
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async listPasskeys(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const passkeys = await PasskeyService.listByUser(userId);
      res.json({ status: 'success', data: passkeys });
    } catch (error) {
      next(error);
    }
  }

  static async deletePasskey(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const { id } = req.params;
      await PasskeyService.delete(userId, id);
      res.json({ status: 'success', message: 'Passkey deleted' });
    } catch (error) {
      next(error);
    }
  }

  static async generatePasskeyRegistration(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const options = await PasskeyService.generateRegistrationOptions(userId);
      // C3 / Stage C: the challenge travels in the JSON body and Next writes the
      // cookie, so the backend emits no browser cookie here. `options.challenge`
      // is not newly disclosed — the WebAuthn library already returns it to the
      // client inside the options it hands back.
      res.json({ status: 'success', data: options });
    } catch (error) {
      next(error);
    }
  }

  static async verifyPasskeyRegistration(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) throw new AppError('Unauthorized', 401);
      const challenge = req.cookies.webauthn_challenge;
      if (!challenge) throw new AppError('Challenge expired or missing', 400);

      const result = await PasskeyService.verifyRegistrationResponse(
        userId,
        challenge,
        req.body,
      );
      // The cookie is now written by Next and cleared by the caller that owns it
      // (`verifyPasskeyRegistration`), so this handler emits no cookie at all.
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }

  static async generatePasskeyLogin(req, res, next) {
    try {
      const { email } = req.body;
      const options = await PasskeyService.generateAuthenticationOptions(email);
      // C3 / Stage C: both cookies move to the caller. The email is the value this
      // request already carries, and the challenge rides inside `options`.
      res.json({ status: 'success', data: options });
    } catch (error) {
      next(error);
    }
  }

  static async verifyPasskeyLogin(req, res, next) {
    try {
      const challenge = req.cookies.webauthn_challenge;
      const email = req.cookies.webauthn_email;
      if (!challenge || !email)
        throw new AppError('Challenge expired or missing', 400);

      const deviceInfo = {
        ip: req.ip,
        ua: req.get('User-Agent'),
        fingerprint: req.body.fingerprint,
      };

      const { user } = await PasskeyService.verifyAuthenticationResponse(
        email,
        challenge,
        req.body,
      );
      const rememberMe = !!req.body.rememberMe;
      const sessionId = uuidv4();
      const { accessToken, refreshToken, sessionExpiresAt } =
        await AuthService.finalizePasskeyLogin(
          user.id,
          deviceInfo,
          sessionId,
          rememberMe,
        );

      // C3 / Stage C: the ceremony cookies are the caller's, and C5 extends that
      // to the session tokens — this handler emits no cookie at all.
      const userWithoutPassword = AuthService.toSafeAuthUser(user);
      res.json({
        status: 'success',
        data: {
          user: userWithoutPassword,
          accessToken,
          refreshToken,
          rememberMe,
          sessionExpiresAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async checkBreach(req, res, next) {
    try {
      const { password } = req.body;
      if (!password || typeof password !== 'string') {
        throw new BadRequestError('Password is required');
      }

      const result = await checkPasswordBreach(password);
      res.json({
        status: 'success',
        data: {
          isBreached: result.isBreached,
          breachCount: result.breachCount,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // SESSION MANAGEMENT
  // ---------------------------------------------------------------------------

  /**
   * GET /api/auth/sessions
   * Lists all active sessions for the authenticated user.
   * Returns session metadata (device, IP, last used) without token hashes.
   */
  static async listSessions(req, res, next) {
    try {
      // The eight metadata columns v7 selected are reproduced exactly: the
      // token hash and the relations stay out of the response.
      const sessions = await prisma.refreshToken.findMany({
        where: { userId: req.user.userId },
        // The eight metadata columns: the token hash and the relations stay out
        // of the response.
        select: {
          id: true,
          ipAddress: true,
          userAgent: true,
          fingerprint: true,
          rememberMe: true,
          lastUsedAt: true,
          expiresAt: true,
          createdAt: true,
        },
        orderBy: { lastUsedAt: 'desc' },
      });

      // Mark which session is the current one
      const currentSessionId = req.user.sessionId;
      const enriched = sessions.map((s) => ({
        ...s,
        isCurrent: s.id === currentSessionId,
      }));

      res.json({ status: 'success', data: enriched });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/auth/sessions/:id
   * Revokes a specific session by ID.
   * Users cannot revoke their own current session (use /logout for that).
   */
  static async revokeSession(req, res, next) {
    try {
      const { id } = req.params;
      const currentSessionId = req.user.sessionId;

      if (id === currentSessionId) {
        throw new BadRequestError(
          'Use /auth/logout to end your current session.',
        );
      }

      // Unchanged: the whole row is read (tokenHash/userId/expiresAt are used to
      // blacklist it) and it is never serialised into the response.
      const session = await prisma.refreshToken.findFirst({
        where: { id },
      });

      if (!session || session.userId !== req.user.userId) {
        throw new NotFoundError('Session not found.');
      }

      // Both statements run in one transaction, in the original order — delete the
      // session row first, then record its hash in the blacklist — so a failure
      // on the second statement rolls the delete back. The result tuple is not
      // consumed here.
      await prisma.$transaction([
        prisma.refreshToken.delete({ where: { id } }),
        prisma.blacklistedToken.create({
          data: {
            tokenHash: session.tokenHash,
            userId: session.userId,
            expiresAt: session.expiresAt,
            reason: 'Manual session revocation',
          },
        }),
      ]);

      await AuditService.log({
        userId: req.user.userId,
        action: AuditAction.SESSION_REVOKED,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent'),
        details: { revokedSessionId: id },
      });

      res.json({ status: 'success', message: 'Session revoked.' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * DELETE /api/auth/sessions
   * Revokes ALL sessions for the authenticated user except the current one.
   */
  static async revokeAllOtherSessions(req, res, next) {
    try {
      const currentSessionId = req.user.sessionId;

      // `NOT: { id }`: `id` is the non-null primary key, so `id: { not }` is the
      // same predicate as `NOT (id = current)`.
      const othersessions = await prisma.refreshToken.findMany({
        where: {
          userId: req.user.userId,
          id: { not: currentSessionId },
        },
      });

      if (othersessions.length === 0) {
        return res.json({
          status: 'success',
          message: 'No other sessions to revoke.',
          data: { revokedCount: 0 },
        });
      }

      // One transaction keeps the original statement order — one `deleteMany` for
      // the same criteria, then one blacklist row per revoked session — so a
      // failing insert rolls the delete back. `revokedCount` comes from the
      // pre-transaction read, as before.
      await prisma.$transaction([
        prisma.refreshToken.deleteMany({
          where: {
            userId: req.user.userId,
            id: { not: currentSessionId },
          },
        }),
        ...othersessions.map((session) =>
          prisma.blacklistedToken.create({
            data: {
              tokenHash: session.tokenHash,
              userId: session.userId,
              expiresAt: session.expiresAt,
              reason: 'Revoke all other sessions',
            },
          }),
        ),
      ]);

      await AuditService.log({
        userId: req.user.userId,
        action: AuditAction.SESSION_REVOKED,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent'),
        details: { revokedCount: othersessions.length, scope: 'all_others' },
      });

      res.json({
        status: 'success',
        message: `${othersessions.length} session(s) revoked.`,
        data: { revokedCount: othersessions.length },
      });
    } catch (error) {
      next(error);
    }
  }

  // ---------------------------------------------------------------------------
  // TEAM INVITATION ACCEPTANCE
  // ---------------------------------------------------------------------------

  /**
   * POST /api/auth/invites/accept
   * Accepts a team invitation. User must be authenticated and the token must
   * match an invitation sent to their email address.
   */
  static async acceptInvitation(req, res, next) {
    try {
      const { token } = req.body;

      if (!token || typeof token !== 'string') {
        throw new BadRequestError('Invitation token is required.');
      }

      const result = await InvitationService.acceptInvitation(
        token,
        req.user.userId,
      );

      res.json({
        status: 'success',
        data: result,
        message: `Invitation accepted. Your role is now '${result.roleName}'.`,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/auth/invites/complete
   * Public: completes an invitation for a first-time invitee by creating the
   * account from the stored invitation, granting its role and consuming it.
   *
   * Deliberately issues no session, so the invitee signs in through the normal
   * login flow afterwards. The response carries only the role name - never the
   * address, the account id, the token or its digest.
   */
  static async completeInvitation(req, res, next) {
    try {
      const { token, password } = req.body;

      if (!token || typeof token !== 'string') {
        throw new BadRequestError('Invitation token is required.');
      }

      const result = await InvitationService.completeInvitation({
        token,
        password,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      res.json({
        status: 'success',
        data: result,
        message: `Your account has been created with the '${result.roleName}' role. Sign in to continue.`,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/auth/invites/status
   * Public and read-only: tells the acceptance page what the link currently
   * means (pending, account_exists, accepted, revoked, expired, invalid)
   * without consuming it or revealing the invited address.
   *
   * A POST rather than a GET so the token travels in the body instead of the
   * request line, keeping it out of access logs and referrers.
   */
  static async getInvitationStatus(req, res, next) {
    try {
      const { token } = req.body;

      if (!token || typeof token !== 'string') {
        throw new BadRequestError('Invitation token is required.');
      }

      const result = await InvitationService.getInvitationStatus(token);

      // Always `success`, even for `invalid`: an unknown token is a normal
      // answer for a stale link, not a transport error.
      res.json({ status: 'success', data: result });
    } catch (error) {
      next(error);
    }
  }
}
