import { describe, expect, it } from 'vitest';

import {
  attemptDeadline,
  DEFAULT_SUBMIT_GRACE_SECONDS,
  isPastDeadline,
  submitGraceSeconds,
} from '../domain/attempt-deadline.js';

/**
 * The attempt deadline window — BR-5.9 and BR-5.17.
 *
 * This is the one place the `expiresAt + grace` comparison is written, so these
 * are the tests that pin the number: 30 seconds, inclusive at its end, and never
 * a decision about what happens next (that is the callers' business).
 *
 * The boundary cases are expressed in milliseconds on purpose — the interesting
 * failures are one millisecond either side, which a seconds-granularity test
 * cannot see.
 */

const at = (iso) => new Date(iso);
const EXPIRES = at('2026-12-03T10:00:00.000Z');

describe('the configured grace', () => {
  it('defaults to the owner-decided 30 seconds', () => {
    expect(DEFAULT_SUBMIT_GRACE_SECONDS).toBe(30);
    // The value the process actually reads is the same 30 unless an environment
    // overrides it, and no test environment does.
    expect(submitGraceSeconds()).toBe(30);
  });

  it('closes the window 30 seconds after expiresAt', () => {
    expect(attemptDeadline(EXPIRES).toISOString()).toBe(
      '2026-12-03T10:00:30.000Z',
    );
  });
});

describe('isPastDeadline', () => {
  it('is open before the deadline', () => {
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T09:59:00.000Z'),
      }),
    ).toBe(false);
  });

  it('is open at expiresAt itself', () => {
    expect(isPastDeadline({ expiresAt: EXPIRES, now: EXPIRES })).toBe(false);
  });

  it('is open through the whole grace', () => {
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:00:15.000Z'),
      }),
    ).toBe(false);
  });

  it('is open exactly at expiresAt + grace — the bound is inclusive', () => {
    // BR-5.9/BR-5.17 say `now <= expiresAt + grace`, so this instant is accepted.
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:00:30.000Z'),
      }),
    ).toBe(false);
  });

  it('is closed one millisecond later', () => {
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:00:30.001Z'),
      }),
    ).toBe(true);
  });

  it('is closed a minute later', () => {
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:01:00.000Z'),
      }),
    ).toBe(true);
  });

  it('never closes an untimed attempt', () => {
    // `expiresAt = NULL` means untimed (BR-5.2), so no grace applies and no
    // amount of elapsed time makes a write late.
    expect(
      isPastDeadline({ expiresAt: null, now: at('2030-01-01T00:00:00.000Z') }),
    ).toBe(false);
    expect(
      isPastDeadline({
        expiresAt: undefined,
        now: at('2030-01-01T00:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('honours an explicit grace, so the boundary is not hard-coded', () => {
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:00:05.000Z'),
        graceSeconds: 0,
      }),
    ).toBe(true);

    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: at('2026-12-03T10:00:05.000Z'),
        graceSeconds: 10,
      }),
    ).toBe(false);
  });

  it('refuses an unusable clock instead of guessing', () => {
    // A missing clock would otherwise evaluate every comparison as `false` and
    // silently leave the window open forever.
    expect(() =>
      isPastDeadline({ expiresAt: EXPIRES, now: '2026-12-03T10:01:00.000Z' }),
    ).toThrow(TypeError);
    expect(() =>
      isPastDeadline({ expiresAt: EXPIRES, now: new Date('nope') }),
    ).toThrow(TypeError);
  });

  it('keeps a deadline of exactly expiresAt + 30s regardless of the timezone of the input', () => {
    // Two representations of the same instant must decide the same way: the
    // window is a UTC duration, not a wall-clock one.
    const asOffset = at('2026-12-03T11:00:30.000+01:00');

    expect(isPastDeadline({ expiresAt: EXPIRES, now: asOffset })).toBe(false);
    expect(
      isPastDeadline({
        expiresAt: EXPIRES,
        now: new Date(asOffset.getTime() + 1),
      }),
    ).toBe(true);
  });
});
