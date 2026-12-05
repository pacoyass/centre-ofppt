import { readFile } from 'node:fs/promises';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import * as serialize from '../core/utils/serialize.js';
import {
  roundHalfUp2,
  toDecimalString,
  toServerTimeIso,
} from '../core/utils/serialize.js';

/**
 * Roadmap item 1.4 — Decimal serialization utilities.
 *
 * Isolated from PostgreSQL and Redis: the module is pure, so nothing here
 * connects to a database or a cache, and no seed script is invoked.
 */

const { Decimal } = Prisma;

describe('Roadmap item 1.4 acceptance cases', () => {
  it('rounds 1.005 half-up to 1.01', () => {
    expect(roundHalfUp2(1.005).toString()).toBe('1.01');
    expect(roundHalfUp2('1.005').toString()).toBe('1.01');
    expect(roundHalfUp2(new Decimal('1.005')).toString()).toBe('1.01');
  });

  it('rounds 2.675 half-up to 2.68', () => {
    expect(roundHalfUp2(2.675).toString()).toBe('2.68');
    expect(roundHalfUp2('2.675').toString()).toBe('2.68');
    expect(roundHalfUp2(new Decimal('2.675')).toString()).toBe('2.68');
  });

  it('is not float arithmetic, which rounds 1.005 down', () => {
    expect(Math.round(1.005 * 100) / 100).toBe(1);
    expect(roundHalfUp2(1.005).toString()).toBe('1.01');
  });

  it('normalizes -0 to positive zero', () => {
    expect(roundHalfUp2(-0).toString()).toBe('0');
    expect(roundHalfUp2(-0).isNeg()).toBe(false);
    expect(roundHalfUp2('-0').toString()).toBe('0');
    expect(roundHalfUp2('-0').isNeg()).toBe(false);
    expect(roundHalfUp2('-0.001').isZero()).toBe(true);
    expect(roundHalfUp2('-0.001').isNeg()).toBe(false);
  });

  it('never serializes a negative zero string', () => {
    expect(toDecimalString('-0.001')).toBe('0.00');
    expect(toDecimalString(-0)).toBe('0.00');
    expect(toDecimalString(new Decimal('-0.004'))).toBe('0.00');
  });

  it('round-trips a value through its string form without drift', () => {
    for (const value of ['12.50', '0.25', '40', '99.99', '0.01', '100']) {
      const serialized = toDecimalString(value);
      expect(new Decimal(serialized).toString()).toBe(
        roundHalfUp2(value).toString(),
      );
    }
  });
});

describe('roundHalfUp2', () => {
  it('returns an exact Prisma Decimal, not a number', () => {
    const result = roundHalfUp2('1.005');

    expect(result).toBeInstanceOf(Decimal);
    expect(Decimal.isDecimal(result)).toBe(true);
  });

  it('rounds the third decimal half-up in both directions', () => {
    expect(roundHalfUp2('12.345').toString()).toBe('12.35');
    expect(roundHalfUp2('0.125').toString()).toBe('0.13');
    expect(roundHalfUp2('-0.125').toString()).toBe('-0.13');
    expect(roundHalfUp2('-1.005').toString()).toBe('-1.01');
  });

  it('rounds exactly-half values away from zero', () => {
    expect(roundHalfUp2('0.005').toString()).toBe('0.01');
    expect(roundHalfUp2('1.015').toString()).toBe('1.02');
    expect(roundHalfUp2('2.225').toString()).toBe('2.23');
  });

  it('leaves values already at 2 dp untouched', () => {
    expect(roundHalfUp2('12.50').toString()).toBe('12.5');
    expect(roundHalfUp2('0.25').toString()).toBe('0.25');
    expect(roundHalfUp2('100').toString()).toBe('100');
    expect(roundHalfUp2('40.00').toString()).toBe('40');
  });

  it('preserves exactness across an intermediate sum', () => {
    expect(new Decimal('0.1').add(new Decimal('0.2')).toString()).toBe('0.3');
    expect(
      roundHalfUp2(new Decimal('0.1').add(new Decimal('0.2'))).toString(),
    ).toBe('0.3');
  });

  it('accepts a Decimal, a number and a decimal string alike', () => {
    expect(roundHalfUp2(new Decimal('2.675')).toString()).toBe('2.68');
    expect(roundHalfUp2(2.675).toString()).toBe('2.68');
    expect(roundHalfUp2('2.675').toString()).toBe('2.68');
  });

  it('rejects non-finite numbers', () => {
    expect(() => roundHalfUp2(Number.NaN)).toThrow(RangeError);
    expect(() => roundHalfUp2(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => roundHalfUp2(Number.NEGATIVE_INFINITY)).toThrow(RangeError);
  });

  it('rejects non-finite Decimals', () => {
    expect(() => roundHalfUp2(new Decimal(Number.NaN))).toThrow(RangeError);
    expect(() => roundHalfUp2(new Decimal('Infinity'))).toThrow(RangeError);
  });

  it('rejects a decimal string that is not a number', () => {
    expect(() => roundHalfUp2('not-a-number')).toThrow(
      /Invalid argument: not-a-number/,
    );
    expect(() => roundHalfUp2('')).toThrow();
  });

  it('rejects unsupported input types', () => {
    expect(() => roundHalfUp2(null)).toThrow(TypeError);
    expect(() => roundHalfUp2(undefined)).toThrow(TypeError);
    expect(() => roundHalfUp2(true)).toThrow(TypeError);
    expect(() => roundHalfUp2({})).toThrow(TypeError);
    expect(() => roundHalfUp2([])).toThrow(TypeError);
    expect(() => roundHalfUp2(new Date())).toThrow(TypeError);
  });

  it('names the offending type in the error message', () => {
    expect(() => roundHalfUp2({})).toThrow(/received object/);
    expect(() => roundHalfUp2([])).toThrow(/received array/);
    expect(() => roundHalfUp2(null)).toThrow(/received null/);
  });
});

describe('toDecimalString', () => {
  it('formats with trailing zeros to exactly 2 dp', () => {
    expect(toDecimalString(new Decimal('12.5'))).toBe('12.50');
    expect(toDecimalString(new Decimal('40'))).toBe('40.00');
    expect(toDecimalString(new Decimal('0'))).toBe('0.00');
    expect(toDecimalString(new Decimal('99.99'))).toBe('99.99');
  });

  it('matches the documented API examples', () => {
    expect(toDecimalString('12.5')).toBe('12.50');
    expect(toDecimalString('40.00')).toBe('40.00');
    expect(toDecimalString('100')).toBe('100.00');
  });

  it('accepts a Decimal, a number and a decimal string', () => {
    expect(toDecimalString(new Decimal('12.5'))).toBe('12.50');
    expect(toDecimalString(12.5)).toBe('12.50');
    expect(toDecimalString('12.5')).toBe('12.50');
  });

  it('rounds half-up before formatting', () => {
    expect(toDecimalString('1.005')).toBe('1.01');
    expect(toDecimalString('2.675')).toBe('2.68');
    expect(toDecimalString('12.345')).toBe('12.35');
    expect(toDecimalString('-3.456')).toBe('-3.46');
  });

  it('formats a percentage boundary', () => {
    expect(toDecimalString(new Decimal('85'))).toBe('85.00');
    expect(toDecimalString(new Decimal('66.6666'))).toBe('66.67');
  });

  it('always returns a string for a numeric input', () => {
    expect(typeof toDecimalString('12.5')).toBe('string');
    expect(typeof toDecimalString(12.5)).toBe('string');
    expect(typeof toDecimalString(new Decimal('12.5'))).toBe('string');
  });

  it('passes null through unchanged', () => {
    expect(toDecimalString(null)).toBeNull();
  });

  it('passes undefined through unchanged', () => {
    expect(toDecimalString(undefined)).toBeUndefined();
  });

  it('never turns an absent nullable value into a zero score', () => {
    expect(toDecimalString(null)).not.toBe('0.00');
    expect(toDecimalString(undefined)).not.toBe('0.00');
  });

  it('rejects unsupported input types', () => {
    expect(() => toDecimalString(true)).toThrow(TypeError);
    expect(() => toDecimalString(false)).toThrow(TypeError);
    expect(() => toDecimalString({})).toThrow(TypeError);
    expect(() => toDecimalString([])).toThrow(TypeError);
  });
});

describe('toServerTimeIso', () => {
  it('formats the documented serverTime instant exactly', () => {
    expect(toServerTimeIso(new Date('2026-11-10T09:00:00.000Z'))).toBe(
      '2026-11-10T09:00:00.000Z',
    );
    expect(toServerTimeIso(new Date('2026-11-10T09:20:00.000Z'))).toBe(
      '2026-11-10T09:20:00.000Z',
    );
  });

  it('emits UTC with millisecond precision and a Z suffix', () => {
    const iso = toServerTimeIso(new Date(1_762_760_400_000));

    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(iso.endsWith('Z')).toBe(true);
    expect(iso).toBe(new Date(1_762_760_400_000).toISOString());
  });

  it('does not convert to a local timezone', () => {
    const instant = new Date('2026-11-10T23:30:00.000Z');

    expect(toServerTimeIso(instant)).toBe('2026-11-10T23:30:00.000Z');
    expect(toServerTimeIso(instant)).toBe(instant.toISOString());
  });

  it('passes null through unchanged', () => {
    expect(toServerTimeIso(null)).toBeNull();
  });

  it('passes undefined through unchanged', () => {
    expect(toServerTimeIso(undefined)).toBeUndefined();
  });

  it('rejects an invalid Date', () => {
    expect(() => toServerTimeIso(new Date(Number.NaN))).toThrow(RangeError);
    expect(() => toServerTimeIso(new Date('nonsense'))).toThrow(RangeError);
  });

  it('rejects non-Date input', () => {
    expect(() => toServerTimeIso('2026-11-10T09:00:00.000Z')).toThrow(
      TypeError,
    );
    expect(() => toServerTimeIso(1_762_760_400_000)).toThrow(TypeError);
    expect(() => toServerTimeIso({})).toThrow(TypeError);
    expect(() => toServerTimeIso([])).toThrow(TypeError);
  });

  it('names the offending type in the error message', () => {
    expect(() => toServerTimeIso('2026-11-10T09:00:00.000Z')).toThrow(
      /received string/,
    );
    expect(() => toServerTimeIso(0)).toThrow(/received number/);
  });
});

describe('input immutability', () => {
  it('does not mutate a Decimal passed to roundHalfUp2', () => {
    const input = new Decimal('1.005');

    roundHalfUp2(input);

    expect(input.toString()).toBe('1.005');
  });

  it('does not mutate a Decimal passed to toDecimalString', () => {
    const input = new Decimal('12.50');

    toDecimalString(input);

    expect(input.toString()).toBe('12.5');
    expect(input.toFixed(2)).toBe('12.50');
  });

  it('does not replace a Decimal held inside an object', () => {
    const score = new Decimal('12.5');
    const input = { result: { score }, title: 'Examen Réseaux' };

    toDecimalString(input.result.score);

    expect(input.result.score).toBe(score);
    expect(Decimal.isDecimal(input.result.score)).toBe(true);
    expect(input.title).toBe('Examen Réseaux');
  });

  it('does not mutate an array of Decimals', () => {
    const points = [new Decimal('0.25'), new Decimal('1.005')];
    const first = points[0];

    const serialized = points.map(toDecimalString);

    expect(serialized).toEqual(['0.25', '1.01']);
    expect(points[0]).toBe(first);
    expect(points[0].toString()).toBe('0.25');
    expect(points[1].toString()).toBe('1.005');
  });

  it('does not mutate a Date passed to toServerTimeIso', () => {
    const input = new Date('2026-11-10T09:00:00.000Z');
    const before = input.getTime();

    toServerTimeIso(input);

    expect(input.getTime()).toBe(before);
    expect(input.toISOString()).toBe('2026-11-10T09:00:00.000Z');
  });
});

describe('module purity', () => {
  // Comments are stripped so these assertions inspect real code, not prose.
  async function readCode() {
    const source = await readFile(
      new URL('../core/utils/serialize.js', import.meta.url),
      'utf8',
    );

    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, '');
  }

  it('exports exactly the documented functions', () => {
    // `toDecimal` is part of the surface: `modules/academics/domain/grading.js:22`
    // and `modules/academics/services/grading.service.js:14` both import it, so it
    // is a consumed export rather than an accidental widening. This list is a set
    // assertion on purpose — it still fails on any *unexpected* addition, which is
    // the guard's real job (catching a leaked Prisma client or Decimal singleton).
    // Note: `docs/architecture/implementation_roadmap.md:69` still describes three
    // exports; that documentation is stale relative to the code.
    expect(Object.keys(serialize).sort()).toEqual([
      'roundHalfUp2',
      'toDecimal',
      'toDecimalString',
      'toServerTimeIso',
    ]);
  });

  it('imports only the Decimal class, never the client singleton', async () => {
    const code = await readCode();

    expect(code).toMatch(/from '@prisma\/client'/);
    expect(code).not.toMatch(/config\/prisma/);
    expect(code).not.toMatch(/PrismaClient/);
  });

  it('contains no database access', async () => {
    const code = await readCode();

    expect(code).not.toMatch(
      /findMany|findUnique|createMany|\$queryRaw|\$transaction|\$connect/,
    );
  });

  it('performs no filesystem, environment or logging access', async () => {
    const code = await readCode();

    expect(code).not.toMatch(/node:fs|node:path|readFile|writeFile/);
    expect(code).not.toMatch(/process\.env/);
    expect(code).not.toMatch(/console\.|logger/);
  });
});
