/**
 * Decimal and server-time serialization helpers — Roadmap item 1.4.
 *
 * Pure by construction: no database access, no filesystem access, no logging,
 * no environment reads, and no mutation of the values passed in. `Prisma` is
 * imported from the package rather than from `core/config/prisma.js` because
 * that module constructs a `PrismaClient` at import time — importing it here
 * would open a connection pool, which this module must never do.
 *
 * Contract sources (docs/architecture):
 * - `database_schema.md` § 4: arithmetic uses Prisma `Decimal` (decimal.js);
 *   rounding is half-up to 2 dp only at the boundaries; JSON carries decimals
 *   as strings (`"12.50"`), because `Decimal` does not survive RSC
 *   serialization.
 * - `api_contracts.md`: `serverTime` is a UTC instant, formatted
 *   `"2026-11-10T09:00:00.000Z"`.
 * - `business_rules.md` BR-0.3: datetimes are stored as UTC; rendering in
 *   `Africa/Casablanca` is a presentation concern and is not applied here.
 *
 * Roadmap item 1.4 acceptance cases: `1.005 -> 1.01`, `2.675 -> 2.68`, `-0`
 * normalization, and string round-trip.
 */

import { Prisma } from '@prisma/client';

const { Decimal } = Prisma;

const DECIMAL_PLACES = 2;

const typeOf = (value) => {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'Date';
  return typeof value;
};

/**
 * Coerces a supported input to a finite `Decimal`.
 *
 * Numbers are accepted because callers may hold an already-parsed literal
 * (e.g. a teacher-entered `0.25`); decimal.js reads a number through its
 * shortest decimal representation, so `1.005` is treated as the literal
 * `1.005` and not as the underlying binary approximation.
 *
 * @param {import('@prisma/client').Prisma.Decimal|number|string} value
 * @returns {InstanceType<typeof Prisma.Decimal>}
 */
export function toDecimal(value) {
  if (Decimal.isDecimal(value)) {
    if (!value.isFinite()) {
      throw new RangeError('Cannot serialize a non-finite Decimal.');
    }
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Cannot serialize the non-finite number ${value}.`);
    }
    return new Decimal(value);
  }

  if (typeof value === 'string') {
    const parsed = new Decimal(value);
    if (!parsed.isFinite()) {
      throw new RangeError(
        `Cannot serialize the non-finite decimal string "${value}".`,
      );
    }
    return parsed;
  }

  throw new TypeError(
    `Expected a Prisma Decimal, a number or a decimal string; received ${typeOf(value)}.`,
  );
}

/**
 * Rounds a decimal to 2 dp, half-up, exactly.
 *
 * Half-up at the third decimal is not achievable with float arithmetic —
 * `Math.round(1.005 * 100) / 100` yields `1`, not `1.01` — so the value is
 * routed through decimal.js. A `Decimal` is returned so intermediate
 * exactness is preserved for the caller; convert to a string at the JSON
 * boundary with `toDecimalString`.
 *
 * A result of zero is normalized to positive zero, so a small negative value
 * never carries a `-0` sign forward.
 *
 * @param {import('@prisma/client').Prisma.Decimal|number|string} value
 * @returns {InstanceType<typeof Prisma.Decimal>}
 */
export function roundHalfUp2(value) {
  const rounded = toDecimal(value).toDecimalPlaces(
    DECIMAL_PLACES,
    Decimal.ROUND_HALF_UP,
  );

  return rounded.isZero() ? new Decimal(0) : rounded;
}

/**
 * Serializes a decimal as the API string contract, always 2 dp (`"12.50"`).
 *
 * Rounding happens before formatting, which is what makes a value that rounds
 * to zero format as `"0.00"` rather than `"-0.00"`. `null` and `undefined`
 * pass through unchanged, so an absent nullable grade is never turned into
 * `"0.00"`.
 *
 * @param {import('@prisma/client').Prisma.Decimal|number|string|null|undefined} value
 * @returns {string|null|undefined}
 */
export function toDecimalString(value) {
  if (value === null || value === undefined) return value;

  return roundHalfUp2(value).toFixed(DECIMAL_PLACES);
}

/**
 * Serializes a `Date` as the UTC ISO 8601 instant the API publishes as
 * `serverTime` (`"2026-11-10T09:00:00.000Z"`).
 *
 * No timezone conversion is applied: the domain stores and compares UTC, and
 * `Africa/Casablanca` rendering belongs to the frontend. `null` and
 * `undefined` pass through unchanged.
 *
 * @param {Date|null|undefined} value
 * @returns {string|null|undefined}
 */
export function toServerTimeIso(value) {
  if (value === null || value === undefined) return value;

  if (!(value instanceof Date)) {
    throw new TypeError(`Expected a Date; received ${typeOf(value)}.`);
  }

  if (Number.isNaN(value.getTime())) {
    throw new RangeError('Cannot serialize an invalid Date.');
  }

  return value.toISOString();
}
