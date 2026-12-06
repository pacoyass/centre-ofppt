import nodemailer from 'nodemailer';
import { config } from '../config/index.js';
import { shouldSendEmail } from './email-preference.js';
import { logger } from './logger.js';

export class EmailService {
  static transporter = nodemailer.createTransport({
    host: config.email.host,
    port: config.email.port,
    secure: config.email.port === 465,
    auth: {
      user: config.email.user,
      pass: config.email.pass,
    },
  });

  static BRAND_COLOR = '#6366f1';
  static BG_COLOR = '#0a0a0b';
  static CARD_BG = '#141416';
  static TEXT_COLOR = '#d1d1d6';

  static getBaseTemplate(content, previewText) {
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${previewText}</title>
        <style>
          body { margin: 0; padding: 0; background-color: ${EmailService.BG_COLOR}; color: ${EmailService.TEXT_COLOR}; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
          .container { max-width: 600px; margin: 40px auto; padding: 0 20px; }
          .card { background-color: ${EmailService.CARD_BG}; border-radius: 16px; border: 1px solid rgba(255,255,255,0.08); padding: 48px; box-shadow: 0 20px 40px -5px rgba(0,0,0,0.4); text-align: center; }
          .logo { color: #fff; font-size: 24px; font-weight: 800; margin-bottom: 40px; text-decoration: none; display: inline-block; letter-spacing: -0.5px; }
          .logo span { color: ${EmailService.BRAND_COLOR}; }
          .heading { color: #ffffff; font-size: 26px; font-weight: 700; margin: 0 0 16px; letter-spacing: -0.5px; }
          .text { color: ${EmailService.TEXT_COLOR}; font-size: 16px; line-height: 1.6; margin: 0 0 24px; }
          .button { display: inline-block; padding: 14px 32px; background-color: ${EmailService.BRAND_COLOR}; color: #ffffff !important; text-decoration: none; border-radius: 12px; font-weight: 600; font-size: 16px; transition: all 0.2s; margin: 8px 0 32px; box-shadow: 0 4px 12px rgba(99, 102, 241, 0.3); }
          .button:hover { background-color: #5558e6; transform: translateY(-1px); box-shadow: 0 6px 16px rgba(99, 102, 241, 0.4); }
          .footer { margin-top: 40px; text-align: center; color: #52525b; font-size: 13px; line-height: 1.5; }
          .footer a { color: #71717a; text-decoration: underline; }
          .divider { height: 1px; background-color: rgba(255,255,255,0.08); margin: 32px 0; }
          .code-block { background-color: rgba(0,0,0,0.3); border-radius: 12px; padding: 20px; font-family: 'SF Mono', SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace; font-size: 24px; color: ${EmailService.BRAND_COLOR}; letter-spacing: 6px; border: 1px solid rgba(255,255,255,0.05); margin: 24px 0; font-weight: 700; }
          .meta-item { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 14px; }
          .meta-label { color: #71717a; }
          .meta-value { color: #fff; font-weight: 500; }
          @media (max-width: 600px) {
            .container { margin: 20px auto; }
            .card { padding: 32px 20px; }
            .heading { font-size: 22px; }
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="card">
            <a href="#" class="logo">TO<span>POS</span></a>
            ${content}
            <div class="divider"></div>
            <div class="footer">
              <p>Sent by TOPOS — academic workspace</p>
              <p>If you have any questions, visit our <a href="#">Help Center</a>.</p>
              <p style="margin-top: 20px; font-size: 11px; opacity: 0.6;">
                This email was intended for you. If you were not expecting this, please secure your account.
              </p>
            </div>
          </div>
        </div>
      </body>
      </html>
    `;
  }

  /**
   * Sends one message. **Throws when the provider refuses it.**
   *
   * Swallowing the failure was the bug this replaces: the notification worker
   * awaits these methods inside its own `try`, so a swallowed error left the job
   * looking successful, `worker.on('failed')` never fired, and the `attempts: 3`
   * retry policy configured on every queued job never ran. A silently discarded
   * email with no retry and no failed-job record is worse than a visible failure.
   *
   * Throwing is therefore the contract, and callers that treat an email as a
   * side effect rather than the operation itself say so explicitly by going
   * through `bestEffort` below. Everything on an authentication path is one of
   * those: a login must not fail because an alert could not be delivered.
   */
  static async sendEmail(to, subject, html) {
    try {
      const info = await EmailService.transporter.sendMail({
        from: config.email.from,
        to,
        subject,
        html,
      });
      logger.info(`Email sent to ${to}: ${info.messageId}`);
      return true;
    } catch (error) {
      logger.error('Email send failed', { error });
      throw error;
    }
  }

  /**
   * Runs a send whose failure must not fail the caller.
   *
   * Resolves `true`/`false` instead of rejecting, so the many call sites that
   * already branch on the boolean keep working unchanged. The work that
   * triggered the email has, by then, already committed - a student created, a
   * session issued, a reset token stored - and turning a delivery problem into a
   * failed request would report the wrong thing to the user.
   *
   * Not used by the queue worker: that path wants the throw, because BullMQ is
   * what retries.
   *
   * @param {string} label what could not be sent, for the log line
   * @param {() => Promise<unknown>} send the call to attempt
   * @returns {Promise<boolean>}
   */
  static async bestEffort(label, send) {
    try {
      const result = await send();
      // A method that skips deliberately (a disabled preference) resolves
      // undefined and is not a failure.
      return result === undefined ? true : Boolean(result);
    } catch (error) {
      logger.error(`[Email] ${label} could not be sent`, { error });
      return false;
    }
  }

  static async sendVerificationEmail(to, verifyLink) {
    const content = `
      <h1 class="heading">Verify your identity</h1>
      <p class="text">Welcome to TOPOS. To maintain the security of your account, please verify your email address to proceed.</p>
      <a href="${verifyLink}" class="button">Verify Account</a>
      <p class="text" style="font-size: 14px; color: #71717a;">This link is valid for 24 hours. If you didn't create an account, you can safely ignore this email.</p>
    `;
    return EmailService.sendEmail(
      to,
      'Verify Your Email Address',
      EmailService.getBaseTemplate(content, 'Verify your email address'),
    );
  }

  static async sendPasswordResetEmail(to, resetLink) {
    const content = `
      <h1 class="heading">Reset password</h1>
      <p class="text">We received a request to reset your password. Click the button below to create a new strong password.</p>
      <a href="${resetLink}" class="button">Reset Password</a>
      <p class="text" style="font-size: 14px; color: #71717a;">This link expires in 1 hour. If you didn't request a password reset, please secure your account immediately.</p>
    `;
    return EmailService.sendEmail(
      to,
      'Reset Your Password',
      EmailService.getBaseTemplate(content, 'Reset your password'),
    );
  }

  static async sendMfaAlert(to, enabled, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendMfaAlert'))) return;
    const content = `
      <h1 class="heading">Security Update</h1>
      <p class="text">
        Multi-Factor Authentication (MFA) has been <strong>${enabled ? 'enabled' : 'disabled'}</strong> for your account.
      </p>
      <div style="background: rgba(99, 102, 241, 0.1); border-radius: 8px; padding: 16px; margin: 24px 0;">
        <p style="margin: 0; color: ${enabled ? '#818cf8' : '#f87171'}; font-weight: 500;">
          ${enabled ? 'Your account is now more secure.' : 'Warning: Your account security is reduced.'}
        </p>
      </div>
      <p class="text">If you did not authorize this change, please contact support immediately.</p>
    `;
    return EmailService.sendEmail(
      to,
      `Security Alert: MFA ${enabled ? 'Enabled' : 'Disabled'}`,
      EmailService.getBaseTemplate(
        content,
        `MFA was ${enabled ? 'enabled' : 'disabled'}`,
      ),
    );
  }

  /**
   * A reminder that two-factor authentication is still switched off.
   *
   * Distinct from `sendMfaAlert`, which reports a change that already happened.
   * This one asks for a change, so it has to be clear that the recipient is the
   * only one who can make it and that no link in it authenticates anything: it
   * carries no token, no code and no recovery material.
   */
  static async sendMfaReminder(to, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendMfaReminder'))) return;
    const content = `
      <h1 class="heading">Turn on two-factor authentication</h1>
      <p class="text">Two-factor authentication is not enabled on your account. It asks for a second check at sign-in, so a stolen password on its own is not enough.</p>
      <a href="${config.appUrl || '#'}/dashboard/security" class="button">Enable 2FA</a>
      <p class="text" style="font-size: 14px; color: #71717a;">An administrator sent you this reminder. It cannot be enabled for you: the setting is yours, on your account's security page.</p>
    `;
    return EmailService.sendEmail(
      to,
      'Enable two-factor authentication',
      EmailService.getBaseTemplate(
        content,
        'Turn on two-factor authentication',
      ),
    );
  }

  static async sendPasskeyAlert(to, action, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendPasskeyAlert'))) return;

    const added = action === 'added';
    const content = `
      <h1 class="heading">Passkey Security Update</h1>
      <p class="text">
        A passkey was <strong>${added ? 'added to' : 'removed from'}</strong> your account.
      </p>
      <p class="text">If you did not authorize this change, secure your account immediately and review your active sessions.</p>
    `;

    return EmailService.sendEmail(
      to,
      `Security Alert: Passkey ${added ? 'Added' : 'Removed'}`,
      EmailService.getBaseTemplate(
        content,
        `Passkey ${added ? 'added' : 'removed'}`,
      ),
    );
  }

  static async sendNewLoginAlert(to, deviceInfo, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendNewLoginAlert'))) return;
    const content = `
      <h1 class="heading">New Login Detected</h1>
      <p class="text">We noticed a new sign-in to your account from an unrecognized device.</p>
      
      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 24px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">Device</span>
          <span class="meta-value">${deviceInfo.os || 'Unknown OS'} - ${deviceInfo.browser || 'Unknown Browser'}</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">Location</span>
          <span class="meta-value">${deviceInfo.location || 'Unknown Location'}</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">IP Address</span>
          <span class="meta-value">${deviceInfo.ip || 'Unknown IP'}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">Time</span>
          <span class="meta-value">${new Date().toUTCString()}</span>
        </div>
      </div>

      <p class="text">If this was you, you can ignore this email. If not, verify your account activity immediately.</p>
      <a href="${config.appUrl || '#'}/dashboard/security" class="button" style="background-color: #ef4444; margin-top: 10px;">Secure My Account</a>
    `;
    return EmailService.sendEmail(
      to,
      'New Login Detected',
      EmailService.getBaseTemplate(
        content,
        'New login detected on your account',
      ),
    );
  }

  /**
   * Sends a team invitation email with a styled accept button.
   * @param {string} to - Recipient email address
   * @param {string} roleName - The role the invitee will receive upon accepting
   * @param {string} inviteLink - The full URL for accepting the invitation
   */
  static async sendTeamInvitation(to, roleName, inviteLink, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendTeamInvitation')))
      return;
    const content = `
      <h1 class="heading">You've been invited</h1>
      <p class="text">
        You have been invited to join the platform as <strong style="color: #fff;">${roleName}</strong>.
        Click the button below to accept your invitation and access your account.
      </p>
      <a href="${inviteLink}" class="button">Accept Invitation</a>
      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 20px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">Invited As</span>
          <span class="meta-value">${roleName}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">Expires</span>
          <span class="meta-value">48 hours from now</span>
        </div>
      </div>
      <p class="text" style="font-size: 14px; color: #71717a;">
        If you were not expecting this invitation, you can safely ignore this email.
        This link will expire in 48 hours.
      </p>
    `;
    return EmailService.sendEmail(
      to,
      "You've been invited to join the platform",
      EmailService.getBaseTemplate(content, 'Team invitation'),
    );
  }

  /**
   * Sends a security alert email for suspicious account activity.
   * @param {string} to - Recipient email address
   * @param {object} details - Object containing reason, severity, ipAddress, userAgent
   */
  static async sendSecurityAlert(to, details, userId = null) {
    if (userId && !(await shouldSendEmail(userId, 'sendSecurityAlert'))) return;
    const content = `
      <h1 class="heading" style="color: #ef4444;">Security Alert</h1>
      <p class="text">We detected suspicious activity on your account that requires immediate attention.</p>

      <div style="background: rgba(239, 68, 68, 0.1); border-radius: 12px; padding: 20px; margin: 24px 0; border: 1px solid rgba(239, 68, 68, 0.2);">
        <p style="margin: 0; color: #f87171; font-weight: 600; font-size: 14px;">
          Critical: ${details.reason || 'Unknown reason'}
        </p>
      </div>

      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 24px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">Severity</span>
          <span class="meta-value" style="color: #f87171;">${details.severity || 'Unknown'}</span>
        </div>
        <div class="meta-item">
          <span class="meta-label">IP Address</span>
          <span class="meta-value">${details.ipAddress || 'Unknown'}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">User Agent</span>
          <span class="meta-value" style="font-size: 12px;">${details.userAgent || 'Unknown'}</span>
        </div>
      </div>

      <p class="text">If this was not you, please secure your account immediately.</p>
      <a href="${config.appUrl || '#'}/dashboard/security" class="button" style="background-color: #ef4444;">Secure My Account</a>
    `;
    return EmailService.sendEmail(
      to,
      'Security Alert: Suspicious Activity Detected',
      EmailService.getBaseTemplate(
        content,
        'Security alert: suspicious activity',
      ),
    );
  }

  /**
   * The suspension notice, and the only route to an appeal.
   *
   * ## Why this one does not consult `shouldSendEmail`
   *
   * Every other message here honours the recipient's notification preferences.
   * This one is **transactional**: it carries the single per-account appeal link,
   * and without it a suspended account has no way to appeal at all. An
   * account-status opt-out is a preference about *notifications*, and letting it
   * suppress this message would turn a delivery preference into a denial of the
   * appeal path. So the send is unconditional, and that is a deliberate policy
   * decision rather than an oversight — `sendAccountActivatedEmail` below keeps
   * its preference check, so the pair is not symmetric on purpose.
   *
   * The third parameter is retained so the positional call contract is unchanged,
   * but it is deliberately not consulted — hence the leading underscore. The
   * caller supplies it correctly now (the controller used to pass `undefined`),
   * and it names the account this notice concerns.
   *
   * `appealUrl` is required. It is built by the caller from the trusted
   * `APP_URL` origin, never from the request's `Host` or forwarding headers, so a
   * spoofed Host cannot re-point the link in a real user's mailbox.
   */
  static async sendSuspensionEmail(
    to,
    { reason, ipAddress, userAgent, appealUrl },
    _userId = null,
  ) {
    if (typeof appealUrl !== 'string' || appealUrl.length === 0) {
      // Fail loudly rather than mail a suspension notice with no way to appeal.
      throw new Error(
        'sendSuspensionEmail requires the per-account appealUrl (built from APP_URL)',
      );
    }

    const content = `
      <h1 class="heading" style="color: #f87171;">Account Suspended</h1>
      <p class="text">Your account has been suspended by an administrator.</p>

      <div style="background: rgba(239, 68, 68, 0.1); border-radius: 12px; padding: 20px; margin: 24px 0; border: 1px solid rgba(239, 68, 68, 0.2);">
        <p style="margin: 0; color: #f87171; font-weight: 600; font-size: 14px;">
          Reason: ${reason}
        </p>
      </div>

      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 24px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">IP Address</span>
          <span class="meta-value">${ipAddress || 'Unknown'}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">User Agent</span>
          <span class="meta-value" style="font-size: 12px;">${userAgent || 'Unknown'}</span>
        </div>
      </div>

      <p class="text">If you believe this was a mistake, you can submit an appeal.</p>
      <a href="${appealUrl}" class="button" style="background-color: #f87171;">Appeal</a>
    `;
    return EmailService.sendEmail(
      to,
      'Account Suspended',
      EmailService.getBaseTemplate(content, 'Your account has been suspended'),
    );
  }

  static async sendAccountActivatedEmail(
    to,
    { ipAddress, userAgent },
    userId = null,
  ) {
    if (userId && !(await shouldSendEmail(userId, 'sendAccountActivatedEmail')))
      return;
    const content = `
      <h1 class="heading" style="color: #4ade80;">Account Reactivated</h1>
      <p class="text">Your account has been reactivated by an administrator. You can now log in and access your account normally.</p>

      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 24px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">IP Address</span>
          <span class="meta-value">${ipAddress || 'Unknown'}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">User Agent</span>
          <span class="meta-value" style="font-size: 12px;">${userAgent || 'Unknown'}</span>
        </div>
      </div>

      <a href="${config.appUrl || '#'}/auth/login" class="button">Log In</a>
    `;
    return EmailService.sendEmail(
      to,
      'Account Reactivated',
      EmailService.getBaseTemplate(
        content,
        'Your account has been reactivated',
      ),
    );
  }

  static async sendAccountDeletionConfirmation(to, { ipAddress, userAgent }) {
    // Deletion is a security-relevant, one-time event — always deliver it.
    // (Gating it on a preference key risks the user never learning their
    // account was deleted; there is no 'account_deleted' preference key.)
    const content = `
      <h1 class="heading" style="color: #ef4444;">Account Deleted</h1>
      <p class="text">Your account has been permanently deleted along with all associated data.</p>

      <div style="text-align: left; background: rgba(255,255,255,0.03); border-radius: 12px; padding: 24px; margin: 24px 0; border: 1px solid rgba(255,255,255,0.05);">
        <div class="meta-item">
          <span class="meta-label">IP Address</span>
          <span class="meta-value">${ipAddress || 'Unknown'}</span>
        </div>
        <div class="meta-item" style="border-bottom: none;">
          <span class="meta-label">User Agent</span>
          <span class="meta-value" style="font-size: 12px;">${userAgent || 'Unknown'}</span>
        </div>
      </div>

      <p class="text">If you did not request this deletion, please contact support immediately.</p>
      <a href="${config.supportUrl || '#'}" class="button" style="background-color: #ef4444;">Contact Support</a>
    `;
    return EmailService.sendEmail(
      to,
      'Account Deleted',
      EmailService.getBaseTemplate(content, 'Your account has been deleted'),
    );
  }
}
