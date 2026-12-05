import { config } from '../../../core/config/index.js';

/**
 * The attempt deadline window, as one predicate.
 *
 * `business_rules.md` BR-5.9 and BR-5.17 both define the same bound — a save and a
 * submission are accepted while `now <= expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS`
 * — and the on-demand finalization that follows a missed deadline is that same
 * bound read a third time. Three copies of the comparison is how the three paths
 * drift apart, so this module is the only place it is written.
 *
 * ## Whole seconds, and why the comparison is not `<`
 *
 * The window is *inclusive* at its end (`now <= expiresAt + grace`), which is what
 * makes "exactly 30 seconds late" still accepted. The grace is a whole number of
 * seconds, so the boundary is computed in milliseconds and compared, not rounded
 * or truncated first: a request arriving at `expiresAt + 30s + 1ms` is late.
 *
 * ## What it deliberately does not decide
 *
 * It does not know a clock — `now` is always an argument — and it does not decide
 * what happens after the deadline. BR-5.9 and BR-5.17 answer that separately
 * (refuse, then finalize on demand), and the callers own it.
 */

/** The documented default, repeated here so a test can assert the contract value. */
export const DEFAULT_SUBMIT_GRACE_SECONDS = 30;

/**
 * The configured grace, in seconds.
 *
 * Read through `config` on every call rather than captured at module load, so a
 * test that stubs the environment and a process that reads it at boot see the
 * same source. A missing or unusable value falls back to the documented default
 * instead of `undefined` — `undefined` would make every comparison `false` and
 * quietly close the window.
 *
 * @returns {number}
 */
export function submitGraceSeconds() {
  const configured = config?.attempt?.submitGraceSeconds;

  return Number.isInteger(configured) && configured >= 0
    ? configured
    : DEFAULT_SUBMIT_GRACE_SECONDS;
}

/**
 * The instant the window closes for one attempt, or `null` when it never closes.
 *
 * An attempt with no `expiresAt` is untimed (`closeAt` was `NULL` at start,
 * BR-5.2), so it has no deadline and no grace to add.
 *
 * @param {Date|null|undefined} expiresAt
 * @param {number} [graceSeconds]
 * @returns {Date|null}
 */
export function attemptDeadline(
  expiresAt,
  graceSeconds = submitGraceSeconds(),
) {
  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    return null;
  }

  return new Date(expiresAt.getTime() + graceSeconds * 1000);
}

/**
 * Whether `now` is past the attempt's deadline, grace included.
 *
 * @param {object} params
 * @param {Date|null|undefined} params.expiresAt the attempt's own `expiresAt`
 * @param {Date} params.now the server clock
 * @param {number} [params.graceSeconds] overrides the configured grace (tests)
 * @returns {boolean} `false` for an untimed attempt, and `false` exactly at the
 *   boundary
 */
export function isPastDeadline({ expiresAt, now, graceSeconds } = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('isPastDeadline: now must be a valid Date');
  }

  const deadline = attemptDeadline(
    expiresAt,
    graceSeconds ?? submitGraceSeconds(),
  );

  // No deadline at all: the attempt never expires, so nothing is late.
  if (deadline === null) return false;

  return now.getTime() > deadline.getTime();
}
