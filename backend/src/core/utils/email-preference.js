import prisma from '../config/prisma.js';

const EMAIL_PREFERENCE_MAP = {
  sendNewLoginAlert: 'new_login',
  sendMfaAlert: 'mfa_changes',
  sendPasskeyAlert: 'mfa_changes',
  // The reminder an administrator sends has its own switch.
  //
  // It shared `mfa_changes` until that key existed in the schema, the allow-list
  // and the settings form. Sharing meant an account that switched off "MFA
  // changes" - a report about its own security setting changing - also silently
  // stopped receiving the one message asking it to turn 2FA on. Those are
  // different requests, so they get different switches: turning off the reports
  // no longer costs the account the reminder.
  sendMfaReminder: 'mfa_reminder',
  sendSuspensionEmail: 'account_status',
  sendAccountActivatedEmail: 'account_status',
  sendSecurityAlert: 'security_alerts',
  sendTeamInvitation: 'team_invitations',
};

const DEFAULTS = {
  new_login: true,
  mfa_changes: true,
  mfa_reminder: true,
  account_status: true,
  security_alerts: true,
  team_invitations: true,
};

/**
 * Checks whether the user wants to receive this type of email.
 * Returns true if no preference is stored (backward compatible).
 */
export async function shouldSendEmail(userId, emailFnName) {
  const key = EMAIL_PREFERENCE_MAP[emailFnName];
  if (!key) return true;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailPreferences: true },
    });
    if (!user) return true;

    const prefs = { ...DEFAULTS, ...(user.emailPreferences || {}) };
    return prefs[key] !== false;
  } catch {
    return true;
  }
}
