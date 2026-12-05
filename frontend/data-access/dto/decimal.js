import "server-only";

/**
 * Decimal DTO — Roadmap item 1.6.
 *
 * The API publishes exact decimals as fixed 2 dp **strings** (`database_schema.md`
 * § 4, `api_contracts.md`), because a Prisma `Decimal` does not survive RSC
 * serialization and a JavaScript number cannot hold the value exactly. This
 * module is the frontend boundary for that representation.
 *
 * It deliberately does **not** reproduce the backend's arithmetic:
 *
 * - No rounding. `roundHalfUp2` / `toDecimalString`
 *   (`backend/src/core/utils/serialize.js`, Roadmap 1.4) own rounding, and
 *   BR-0.4 allows half-up rounding only at the boundaries defined there. A
 *   second rounding policy in the frontend would be a competing one.
 * - No coercion. A value is either a valid fixed 2 dp string or it is rejected;
 *   `parseFloat`/`Number` are never used, so a decimal can never be silently
 *   routed through floating point.
 * - No filling in. `null` and `undefined` pass through unchanged, mirroring
 *   `toDecimalString`, so an absent nullable grade is never turned into `"0.00"`
 *   and a missing value is never turned into zero.
 *
 * The backend normalises a result of zero to positive zero, so `"-0.00"` is
 * never published. That normalisation is not repeated here — it has exactly one
 * owner, already.
 */

/** Decimal places the API contract fixes for every published decimal. */
export const DECIMAL_PLACES = 2;

/**
 * Canonical published form: an optional sign, an integer part without
 * superfluous leading zeros, and exactly {@link DECIMAL_PLACES} decimals —
 * e.g. `"12.50"`, `"0.00"`, `"-3.75"`. This is what `Decimal.toFixed(2)`
 * produces, so it is the only shape a conforming backend can emit.
 */
export const DECIMAL_STRING_PATTERN = /^-?(?:0|[1-9]\d*)\.\d{2}$/;

/**
 * @param {unknown} value
 * @returns {boolean} whether the value is a canonical fixed 2 dp decimal string
 */
export function isDecimalString(value) {
  return typeof value === "string" && DECIMAL_STRING_PATTERN.test(value);
}

/**
 * Converts one published decimal to its DTO value.
 *
 * `null` and `undefined` pass through unchanged. A canonical fixed 2 dp string
 * is returned **byte-for-byte**, so trailing zeros and precision are preserved:
 * `"12.50"` stays `"12.50"` and never becomes `12.5`.
 *
 * Anything else throws, because the frontend cannot repair it without inventing
 * a rounding or padding policy the backend already owns.
 *
 * @param {unknown} value a value as published by the API
 * @returns {string|null|undefined} the same decimal string, or `null`/`undefined`
 * @throws {TypeError} when the value is not a string, `null` or `undefined`
 * @throws {RangeError} when a string is not the canonical fixed 2 dp form
 */
export function mapToDecimalDTO(value) {
  if (value === null || value === undefined) return value;

  if (typeof value !== "string") {
    throw new TypeError(
      `Expected a fixed 2 dp decimal string, null or undefined; received ${describe(value)}.`,
    );
  }

  if (!DECIMAL_STRING_PATTERN.test(value)) {
    throw new RangeError(
      `Expected a canonical fixed 2 dp decimal string (e.g. "12.50"); received "${value}".`,
    );
  }

  return value;
}

/**
 * @param {unknown} value
 * @returns {string} a short description for error messages
 */
function describe(value) {
  if (Array.isArray(value)) return "an array";
  if (value instanceof Date) return "a Date object";
  return `a ${typeof value}`;
}
