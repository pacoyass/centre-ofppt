/**
 * Severity thresholds for the console's indicators.
 *
 * These are an **initial product policy**, not a security boundary derived from
 * data: nothing here was measured against real incident rates. They are named,
 * frozen, and live in one file so a change is a one-line edit rather than a hunt
 * through components.
 *
 * Each entry declares the boundary at which a severity starts:
 *
 *   dangerBelow / dangerAbove   the value is `danger` past this point
 *   warningBelow / warningAbove otherwise, `warning` past this point
 *   (nothing tripped)            `success`
 *
 * A missing metric is never passed here as `0` - `severityFor` returns `null` for
 * anything that is not a finite number, so "unknown" and "fine" stay distinct.
 */

/** MFA adoption, as a percentage of live accounts. */
export const MFA_ADOPTION = Object.freeze({
  dangerBelow: 50,
  warningBelow: 80,
});

/** Failed sign-in attempts in the last 24 hours. */
export const FAILED_LOGINS_24H = Object.freeze({
  dangerAbove: 20,
  warningAbove: 0,
});

/** Accounts locked by failed sign-ins. Any lock is worth a look. */
export const LOCKED_ACCOUNTS = Object.freeze({ dangerAbove: 0 });

/** Live accounts whose email address was never verified. */
export const UNVERIFIED_EMAILS = Object.freeze({ warningAbove: 0 });

/** Live accounts suspended by an administrator. */
export const SUSPENDED_ACCOUNTS = Object.freeze({ dangerAbove: 0 });

/** Every indicator the console can judge, keyed by the name its value travels as. */
export const THRESHOLDS = Object.freeze({
  mfaAdoption: MFA_ADOPTION,
  failedLogins24h: FAILED_LOGINS_24H,
  lockedAccounts: LOCKED_ACCOUNTS,
  unverifiedEmails: UNVERIFIED_EMAILS,
  suspendedAccounts: SUSPENDED_ACCOUNTS,
});

/**
 * The indicators the "Needs attention" band may raise, in the order they are
 * considered. Exactly three by decision: the band is a glance, not a report, and
 * this list is what bounds it - a fourth entry here would need a fourth slot.
 */
export const ATTENTION_INDICATORS = Object.freeze([
  "mfaAdoption",
  "lockedAccounts",
  "unverifiedEmails",
]);
