import { describe, expect, it } from 'vitest';

import {
  AUTHORING_LIMITS,
  authoredStrings,
  collectLengthViolations,
} from '../domain/authoring-limits.js';

/**
 * The 500-character authoring limit for `TOKEN_GROUPS` strings.
 *
 * The requirement is not "reject anything long" but "reject anything long that
 * is *new*". A question that already stores an over-limit string must stay
 * editable, because `PATCH` replaces `gradingConfig` wholesale — a plain schema
 * `max()` would make such a question impossible to save at all. These tests pin
 * that distinction from both sides.
 */

const LONG = 'x'.repeat(AUTHORING_LIMITS.ANYOF_MAX_CHARS + 1);
const AT_LIMIT = 'y'.repeat(AUTHORING_LIMITS.ANYOF_MAX_CHARS);

/** @param {string[]} anyOf @returns {object} */
const withGroups = (anyOf) => ({
  matchMode: 'TOKEN_GROUPS',
  groups: [{ id: 'g1', points: 1, anyOf }],
});

describe('authoring limits — the decided values', () => {
  it('is 500 for anyOf and forbidden, 2000 for a student answer', () => {
    expect(AUTHORING_LIMITS.ANYOF_MAX_CHARS).toBe(500);
    expect(AUTHORING_LIMITS.FORBIDDEN_MAX_CHARS).toBe(500);
    // Recorded for the submit schema; not enforced in this slice.
    expect(AUTHORING_LIMITS.ANSWER_MAX_CHARS).toBe(2000);
  });
});

describe('authoredStrings', () => {
  it('walks every anyOf and both forbidden spellings by path', () => {
    const found = authoredStrings({
      groups: [
        { id: 'g1', points: 1, anyOf: ['a', 'b'] },
        { id: 'g2', points: 1, anyOf: ['c'] },
      ],
      forbidden: [
        { id: 'f1', sequences: ['s1'], penalty: 1 },
        { id: 'f2', patterns: ['p1'], penalty: 1 },
      ],
    });

    expect(found.map((entry) => entry.path)).toEqual([
      'groups[0].anyOf[0]',
      'groups[0].anyOf[1]',
      'groups[1].anyOf[0]',
      'forbidden[0].sequences[0]',
      'forbidden[1].patterns[0]',
    ]);
  });

  it('ignores non-strings and an empty config', () => {
    expect(authoredStrings(null)).toEqual([]);
    expect(authoredStrings({})).toEqual([]);
    expect(
      authoredStrings({ groups: [{ anyOf: [1, null, 'ok'] }] }).map(
        (entry) => entry.value,
      ),
    ).toEqual(['ok']);
  });
});

describe('collectLengthViolations — new values', () => {
  it('accepts a string exactly at the limit', () => {
    expect(collectLengthViolations({ next: withGroups([AT_LIMIT]) })).toEqual(
      [],
    );
  });

  it('rejects a string one character over the limit', () => {
    const violations = collectLengthViolations({ next: withGroups([LONG]) });

    expect(violations).toHaveLength(1);
    expect(violations[0].path).toBe('groups[0].anyOf[0]');
    expect(violations[0].limit).toBe(500);
    expect(violations[0].length).toBe(501);
  });

  it('rejects an over-limit forbidden sequence or pattern', () => {
    for (const key of ['sequences', 'patterns']) {
      const violations = collectLengthViolations({
        next: { forbidden: [{ id: 'f1', [key]: [LONG], penalty: 1 }] },
      });

      expect(violations).toHaveLength(1);
      expect(violations[0].path).toBe(`forbidden[0].${key}[0]`);
    }
  });

  it('reports every offending string, not just the first', () => {
    const violations = collectLengthViolations({
      next: withGroups([LONG, AT_LIMIT, LONG]),
    });

    expect(violations.map((entry) => entry.path)).toEqual([
      'groups[0].anyOf[0]',
      'groups[0].anyOf[2]',
    ]);
  });
});

describe('collectLengthViolations — grandfathering', () => {
  it('allows an over-limit string that is unchanged', () => {
    // The whole point: this question already stores a long value, and the
    // teacher is saving something else. Rejecting it would strand the question.
    const stored = withGroups([LONG]);

    expect(
      collectLengthViolations({
        next: { ...stored, matchMode: 'TOKEN_GROUPS', allowExtraTokens: true },
        previous: stored,
      }),
    ).toEqual([]);
  });

  it('rejects an over-limit string that changed', () => {
    const violations = collectLengthViolations({
      next: withGroups([`${LONG}x`]),
      previous: withGroups([LONG]),
    });

    expect(violations).toHaveLength(1);
  });

  it('rejects a long string moved to a different index', () => {
    // Position is part of identity: a move is an edit, not a preservation.
    const violations = collectLengthViolations({
      next: withGroups(['short', LONG]),
      previous: withGroups([LONG, 'short']),
    });

    expect(violations).toHaveLength(1);
    expect(violations[0].path).toBe('groups[0].anyOf[1]');
  });

  it('allows shortening an over-limit string', () => {
    expect(
      collectLengthViolations({
        next: withGroups(['short']),
        previous: withGroups([LONG]),
      }),
    ).toEqual([]);
  });

  it('rejects a long string when there is no previous config', () => {
    expect(collectLengthViolations({ next: withGroups([LONG]) })).toHaveLength(
      1,
    );
    expect(
      collectLengthViolations({ next: withGroups([LONG]), previous: null }),
    ).toHaveLength(1);
  });

  it('keeps grandfathering per path, not per config', () => {
    // One long value unchanged and one long value new: only the new one fails.
    const previous = withGroups([LONG]);
    const violations = collectLengthViolations({
      next: {
        ...previous,
        groups: [...previous.groups, { id: 'g2', points: 1, anyOf: [LONG] }],
      },
      previous,
    });

    expect(violations.map((entry) => entry.path)).toEqual([
      'groups[1].anyOf[0]',
    ]);
  });
});
