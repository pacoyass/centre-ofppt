import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  COVER_STATE_LIMIT,
  findBestCover,
  GRADING_ENGINE_VERSION,
  gradeAnswer,
  STRATEGY,
  ZERO_REASON,
} from '../domain/grading.js';

const { Decimal } = Prisma;

/**
 * The pure grading engine — `business_rules.md` § 6.1–6.6.
 *
 * Expectations are compared as `Decimal` strings so a float leaking into the
 * arithmetic fails here instead of rounding twice. The § 6.4 worked examples and
 * the § 6.6 tie-break example are reproduced verbatim.
 */

/** @param {object} overrides @returns {object} */
function question(overrides) {
  return {
    type: 'SHORT_TEXT',
    points: '4.00',
    gradingConfig: {},
    options: [],
    accepted: [],
    ...overrides,
  };
}

/** @param {object} result @returns {string} */
const awarded = (result) => result.awarded.toString();

/** The § 6.6 Mode B config, points = 4. */
function tokenGroupQuestion(config = {}) {
  return question({
    type: 'CISCO_CLI',
    points: '4.00',
    gradingConfig: {
      matchMode: 'TOKEN_GROUPS',
      caseSensitive: false,
      groups: [
        { id: 'g1', points: 2, anyOf: ['interface gi0/1'] },
        {
          id: 'g2',
          points: 1,
          anyOf: ['ip address 192.168.1.1 255.255.255.0'],
        },
        { id: 'g3', points: 1, anyOf: ['no shutdown'] },
      ],
      ...config,
    },
  });
}

const FULL =
  'interface gi0/1\nip address 192.168.1.1 255.255.255.0\nno shutdown';

describe('engine contract (§ 6.1)', () => {
  it('reports a version and a registered strategy name', () => {
    expect(GRADING_ENGINE_VERSION).toBe(1);
    expect(
      gradeAnswer({
        question: question({ accepted: [{ value: 'x' }] }),
        answer: { textAnswer: 'x' },
      }).strategy,
    ).toBe(STRATEGY.SHORT_TEXT);
  });

  it('refuses an unregistered type instead of guessing', () => {
    expect(() =>
      gradeAnswer({ question: question({ type: 'MATCHING' }), answer: {} }),
    ).toThrow(/No grading strategy is registered/);
  });

  it('is deterministic: identical input yields identical output', () => {
    const input = {
      question: question({
        type: 'MULTIPLE_CHOICE',
        points: '3.00',
        gradingConfig: { partialCredit: 'PROPORTIONAL' },
        options: [
          { id: 'a', isCorrect: true },
          { id: 'b', isCorrect: false },
        ],
      }),
      answer: { selectedOptionIds: ['a', 'b'] },
    };

    const first = gradeAnswer(input);
    const second = gradeAnswer(input);

    expect(first.awarded.toString()).toBe(second.awarded.toString());
    expect(first.breakdown).toEqual(second.breakdown);
    expect(first.reason).toBe(second.reason);
  });
});

describe('§ 6.3 single choice and true/false', () => {
  const base = question({
    type: 'SINGLE_CHOICE',
    points: '2.00',
    options: [
      { id: 'a', isCorrect: true },
      { id: 'b', isCorrect: false },
    ],
  });

  it.each([
    [['a'], '2'],
    [['b'], '0'],
    [[], '0'],
    [['a', 'b'], '0'],
  ])('selection %j scores %s', (selectedOptionIds, expected) => {
    expect(
      awarded(gradeAnswer({ question: base, answer: { selectedOptionIds } })),
    ).toBe(expected);
  });

  it('applies the same rule to TRUE_FALSE', () => {
    const tf = question({
      type: 'TRUE_FALSE',
      points: '1.00',
      options: [
        { id: 't', isCorrect: true },
        { id: 'f', isCorrect: false },
      ],
    });

    expect(
      awarded(
        gradeAnswer({ question: tf, answer: { selectedOptionIds: ['t'] } }),
      ),
    ).toBe('1');
    expect(
      awarded(
        gradeAnswer({ question: tf, answer: { selectedOptionIds: ['f'] } }),
      ),
    ).toBe('0');
  });
});

describe('§ 6.4 multiple choice — the documented worked examples', () => {
  const base = question({
    type: 'MULTIPLE_CHOICE',
    points: '4.00',
    options: [
      { id: 'A', isCorrect: true },
      { id: 'B', isCorrect: true },
      { id: 'C', isCorrect: true },
      { id: 'D', isCorrect: false },
      { id: 'E', isCorrect: false },
    ],
  });

  const proportional = {
    ...base,
    gradingConfig: { partialCredit: 'PROPORTIONAL' },
  };
  const proportionalSubtract = {
    ...base,
    gradingConfig: {
      partialCredit: 'PROPORTIONAL',
      distractorPenalty: 'SUBTRACT_PER_WRONG',
    },
  };

  it.each([
    [['A', 'B', 'C'], '4', '4'],
    [['A', 'D'], '1.33', '0'],
    [['D', 'E'], '0', '0'],
    [[], '0', '0'],
  ])('submission %j scores %s proportional and %s with the wrong-answer penalty', (selectedOptionIds, none, subtract) => {
    expect(
      awarded(
        gradeAnswer({ question: proportional, answer: { selectedOptionIds } }),
      ),
    ).toBe(none);
    expect(
      awarded(
        gradeAnswer({
          question: proportionalSubtract,
          answer: { selectedOptionIds },
        }),
      ),
    ).toBe(subtract);
  });

  it('defaults to ALL_OR_NOTHING when partialCredit is absent', () => {
    expect(
      awarded(
        gradeAnswer({
          question: base,
          answer: { selectedOptionIds: ['A', 'D'] },
        }),
      ),
    ).toBe('0');
    expect(
      awarded(
        gradeAnswer({
          question: base,
          answer: { selectedOptionIds: ['A', 'B', 'C'] },
        }),
      ),
    ).toBe('4');
  });

  it('never exceeds the question points and never goes below zero', () => {
    expect(
      awarded(
        gradeAnswer({
          question: proportionalSubtract,
          answer: { selectedOptionIds: ['D', 'E'] },
        }),
      ),
    ).toBe('0');
    expect(
      awarded(
        gradeAnswer({
          question: proportional,
          answer: { selectedOptionIds: ['A', 'A', 'B', 'C'] },
        }),
      ),
    ).toBe('4');
  });
});

describe('§ 6.5 short text', () => {
  const base = question({
    type: 'SHORT_TEXT',
    points: '3.00',
    gradingConfig: { trimWhitespace: true, caseSensitive: false },
    accepted: [{ value: 'OSPF' }, { value: '  Shortest Path First  ' }],
  });

  it('matches exactly after normalization', () => {
    expect(
      awarded(
        gradeAnswer({ question: base, answer: { textAnswer: '  ospf ' } }),
      ),
    ).toBe('3');
  });

  it('scores zero for a different answer, with no fuzzy forgiveness', () => {
    const result = gradeAnswer({
      question: base,
      answer: { textAnswer: 'ospf routing' },
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBeNull();
    expect(result.breakdown[0].satisfied).toBe(false);
  });

  it('gives EMPTY, not a plain mismatch, for a blank answer', () => {
    const result = gradeAnswer({
      question: base,
      answer: { textAnswer: '   ' },
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBe(ZERO_REASON.EMPTY);
    expect(result.breakdown[0].ruleId).toBe('EMPTY');
  });

  it('does not treat an empty accepted form as a match for an empty answer', () => {
    const trap = question({
      type: 'SHORT_TEXT',
      points: '3.00',
      accepted: [{ value: '   ' }],
    });

    expect(
      awarded(gradeAnswer({ question: trap, answer: { textAnswer: '' } })),
    ).toBe('0');
  });
});

describe('§ 6.6 Mode A — EXACT_ONE_OF', () => {
  const base = question({
    type: 'CISCO_CLI',
    points: '2.00',
    gradingConfig: { matchMode: 'EXACT_ONE_OF', caseSensitive: false },
    accepted: [
      { value: 'interface gi0/1' },
      { value: 'int gigabitethernet0/1' },
    ],
  });

  it('matches a listed form after command normalization', () => {
    expect(
      awarded(
        gradeAnswer({
          question: base,
          answer: { textAnswer: '  INTERFACE   Gi0/1  ' },
        }),
      ),
    ).toBe('2');
  });

  it('scores zero for an equivalent command the teacher did not list', () => {
    expect(
      awarded(
        gradeAnswer({
          question: base,
          answer: { textAnswer: 'interface GigabitEthernet0/1' },
        }),
      ),
    ).toBe('0');
  });
});

describe('§ 6.6 Mode B — TOKEN_GROUPS, extra tokens allowed', () => {
  it('awards the sum of satisfied groups', () => {
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion(),
          answer: { textAnswer: FULL },
        }),
      ),
    ).toBe('4');
  });

  it('awards partial credit for a subset of groups', () => {
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion(),
          answer: { textAnswer: 'interface gi0/1\nno shutdown' },
        }),
      ),
    ).toBe('3');
  });

  it('requires a contiguous ordered run, not a scattered match', () => {
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion(),
          answer: { textAnswer: '192.168.1.1 ip 255.255.255.0 address' },
        }),
      ),
    ).toBe('0');
  });

  /**
   * `true` and an absent key are the documented "extra tokens are ignored" case:
   * each group is judged on its own, so surrounding config lines change nothing.
   */
  it('ignores tokens around a group when the key is true or absent', () => {
    const noisy = 'enable configure terminal interface gi0/1 exit';

    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion(),
          answer: { textAnswer: noisy },
        }),
      ),
    ).toBe('2');
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion({ allowExtraTokens: true }),
          answer: { textAnswer: noisy },
        }),
      ),
    ).toBe('2');
  });
  /**
   * The span a satisfied group claims decides whether a forbidden occurrence
   * counts as "inside an accepted alternative". Choosing the first `anyOf` entry
   * that happens to match would make that verdict depend on authoring order, so
   * the rule is earliest start, then the longest span — and reversing the
   * alternatives must change nothing, breakdown included.
   */
  it('records the same span whatever order anyOf is written in', () => {
    const canvas = 'interface gi0/1\nno shutdown\nshutdown';
    const build = (anyOf) =>
      question({
        type: 'CISCO_CLI',
        points: '4.00',
        gradingConfig: {
          matchMode: 'TOKEN_GROUPS',
          caseSensitive: false,
          forbidden: [{ id: 'f1', sequences: ['shutdown'], penalty: 1 }],
          // `shutdown` alone matches at token 2 and `no shutdown` spans 1..3, so
          // the earliest start wins and the trailing `shutdown` stays external.
          groups: [{ id: 'g1', points: 4, anyOf }],
        },
      });

    const forward = gradeAnswer({
      question: build(['no shutdown', 'shutdown']),
      answer: { textAnswer: canvas },
    });
    const reversed = gradeAnswer({
      question: build(['shutdown', 'no shutdown']),
      answer: { textAnswer: canvas },
    });

    expect(awarded(reversed)).toBe(awarded(forward));
    // The whole verdict layer must match, not just the total.
    expect(reversed.breakdown).toEqual(forward.breakdown);
  });
});

describe('§ 6.6 Mode B — TOKEN_GROUPS with allowExtraTokens = false', () => {
  it('awards full credit when the groups cover every token exactly', () => {
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion({ allowExtraTokens: false }),
          answer: { textAnswer: FULL },
        }),
      ),
    ).toBe('4');
  });

  it('still gives partial credit for a single-group cover', () => {
    // Any subset may form a cover: one group covering the whole answer is valid.
    expect(
      awarded(
        gradeAnswer({
          question: tokenGroupQuestion({ allowExtraTokens: false }),
          answer: { textAnswer: 'no shutdown' },
        }),
      ),
    ).toBe('1');
  });

  it('scores zero when a token sits outside every alternative', () => {
    const result = gradeAnswer({
      question: tokenGroupQuestion({ allowExtraTokens: false }),
      answer: { textAnswer: `enable\n${FULL}` },
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBe(ZERO_REASON.COVER_INCOMPLETE);
    expect(
      result.breakdown.some((entry) => entry.ruleId === 'COVER_INCOMPLETE'),
    ).toBe(true);
    // No group counts when there is no cover.
    expect(
      result.breakdown
        .filter((entry) => entry.ruleId === 'GROUP')
        .every((entry) => entry.satisfied === false),
    ).toBe(true);
  });

  it('gives partial credit when the satisfied subset covers the answer exactly', () => {
    // `interface gi0/1` + `no shutdown` covers all four tokens, so this IS a
    // valid cover — g2 simply does not participate. The name of this test used to
    // claim a gap, which was wrong: the answer is fully covered and scores 3.
    const result = gradeAnswer({
      question: tokenGroupQuestion({ allowExtraTokens: false }),
      answer: { textAnswer: 'interface gi0/1\nno shutdown' },
    });

    expect(awarded(result)).toBe('3');
    expect(result.reason).toBeNull();
  });

  it('scores zero when a token between two covered spans is left as a gap', () => {
    // `bogus` sits between g1's span and g3's span: covered 0..2 and 3..5, with
    // position 2 uncovered. That is a genuine gap, not a partial cover.
    const result = gradeAnswer({
      question: tokenGroupQuestion({ allowExtraTokens: false }),
      answer: { textAnswer: 'interface gi0/1\nbogus\nno shutdown' },
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBe(ZERO_REASON.COVER_INCOMPLETE);
  });

  it('rejects an overlapping cover', () => {
    // `a b c` cannot be covered by `a b` and `b c` together: the spans overlap
    // at `b`, so no exact cover exists.
    const overlapping = question({
      type: 'CISCO_CLI',
      points: '2.00',
      gradingConfig: {
        matchMode: 'TOKEN_GROUPS',
        allowExtraTokens: false,
        groups: [
          { id: 'x', points: 1, anyOf: ['a b'] },
          { id: 'y', points: 1, anyOf: ['b c'] },
        ],
      },
    });

    const result = gradeAnswer({
      question: overlapping,
      answer: { textAnswer: 'a b c' },
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBe(ZERO_REASON.COVER_INCOMPLETE);
  });

  it('picks the highest-scoring cover when several are valid (T1)', () => {
    // The § 6.6 worked tie-break: answer `a b`, three 1-point groups.
    const tie = question({
      type: 'CISCO_CLI',
      points: '3.00',
      gradingConfig: {
        matchMode: 'TOKEN_GROUPS',
        allowExtraTokens: false,
        groups: [
          { id: 'g1', points: 1, anyOf: ['a'] },
          { id: 'g2', points: 1, anyOf: ['b'] },
          { id: 'g3', points: 1, anyOf: ['a b'] },
        ],
      },
    });

    const result = gradeAnswer({
      question: tie,
      answer: { textAnswer: 'a b' },
    });

    // g1 + g2 = 2 beats g3 = 1.
    expect(awarded(result)).toBe('2');
    const satisfied = result.breakdown
      .filter((entry) => entry.ruleId === 'GROUP' && entry.satisfied)
      .map((entry) => entry.points.toString());
    expect(satisfied).toEqual(['1', '1']);
  });
});

describe('findBestCover — the bounded search', () => {
  const tokensOf = (text) => text.split(' ');

  it('returns the maximum-weight cover and a state count', () => {
    const groups = [
      { id: 'g1', points: 1, anyOf: ['a'] },
      { id: 'g2', points: 1, anyOf: ['b'] },
      { id: 'g3', points: 1, anyOf: ['a b'] },
    ];

    const best = findBestCover({ tokens: tokensOf('a b'), groups });

    expect(best.points.toString()).toBe('2');
    expect(best.cover).toHaveLength(2);
    expect(best.exhausted).toBe(false);
    expect(best.states).toBeLessThan(COVER_STATE_LIMIT);
  });

  it('uses each group at most once', () => {
    // `g1` offers both tokens, but one group cannot cover the answer twice.
    const groups = [{ id: 'g1', points: 5, anyOf: ['a', 'b'] }];

    const best = findBestCover({ tokens: tokensOf('a b'), groups });

    expect(best.cover).toBeNull();
    expect(best.points.toString()).toBe('0');
  });

  it('returns null when no exact cover exists', () => {
    const best = findBestCover({
      tokens: tokensOf('a c'),
      groups: [{ id: 'g1', points: 1, anyOf: ['a'] }],
    });

    expect(best.cover).toBeNull();
  });

  /**
   * Performance evidence, not an assertion about the abstract worst case.
   *
   * The largest configurable question is 20 groups × 20 alternatives
   * (`QUESTION_GROUPS_MAX` / `QUESTION_ANYOF_MAX`). This builds a dense instance
   * of that size and records the real state count, so the budget is a measured
   * margin rather than a guess.
   */
  it('stays far inside the state budget at the configurable maximum', () => {
    const groupCount = 20;
    const alternativeCount = 20;
    const runLength = 3;
    const words = Array.from(
      { length: groupCount * runLength },
      (_, index) => `t${index}`,
    );

    const groups = Array.from({ length: groupCount }, (_, groupIndex) => {
      // One alternative is the group's own three-word run, so the 20 groups
      // together cover all 60 tokens exactly once and a cover exists. The other
      // 19 alternatives are single words, which is what makes the instance dense
      // without making it solvable only by the intended split.
      const own = words
        .slice(groupIndex * runLength, groupIndex * runLength + runLength)
        .join(' ');
      const decoys = Array.from(
        { length: alternativeCount - 1 },
        (_, altIndex) => words[(groupIndex + altIndex) % words.length],
      );

      return {
        id: `g${groupIndex}`,
        points: 1,
        anyOf: [own, ...decoys],
      };
    });

    const best = findBestCover({ tokens: words, groups });

    expect(best.exhausted).toBe(false);
    expect(best.states).toBeLessThan(COVER_STATE_LIMIT);
    // The cover is found and uses every group once: 20 groups × 3 tokens.
    expect(best.cover).toHaveLength(groupCount);
    expect(best.points.toString()).toBe('20');
  });
});

describe('§ 6.6 forbidden — protection inside accepted alternatives', () => {
  const withShutdown = (extra = {}) =>
    tokenGroupQuestion({
      forbidden: [{ id: 'f1', sequences: ['shutdown'], penalty: 1 }],
      ...extra,
    });

  it('does not penalise an occurrence inside a satisfied alternative', () => {
    // `shutdown` lives inside the accepted `no shutdown`, so nothing is charged.
    const result = gradeAnswer({
      question: withShutdown(),
      answer: { textAnswer: FULL },
    });

    expect(awarded(result)).toBe('4');
    const forbidden = result.breakdown.find(
      (entry) => entry.ruleId === 'FORBIDDEN',
    );
    expect(forbidden.satisfied).toBe(true);
    expect(forbidden.points.toString()).toBe('0');
  });

  it('penalises an occurrence outside every accepted alternative', () => {
    const result = gradeAnswer({
      question: withShutdown(),
      answer: { textAnswer: 'interface gi0/1\nshutdown' },
    });

    expect(awarded(result)).toBe('1');
  });

  it('charges once when an occurrence is inside and another is outside', () => {
    const result = gradeAnswer({
      question: withShutdown(),
      answer: { textAnswer: `${FULL}\nshutdown` },
    });

    // 4 from the groups, one deduction for the external `shutdown`.
    expect(awarded(result)).toBe('3');
  });

  it('charges once however many external occurrences exist', () => {
    const result = gradeAnswer({
      question: withShutdown(),
      answer: { textAnswer: `${FULL}\nshutdown\nshutdown` },
    });

    expect(awarded(result)).toBe('3');
  });

  it('accepts the `patterns` spelling of a forbidden rule', () => {
    const spelled = tokenGroupQuestion({
      forbidden: [{ id: 'f1', patterns: ['shutdown'], penalty: 1 }],
    });

    expect(
      awarded(
        gradeAnswer({
          question: spelled,
          answer: { textAnswer: 'interface gi0/1\nshutdown' },
        }),
      ),
    ).toBe('1');
  });

  it('clamps a penalty larger than the sum to zero, never negative', () => {
    const harsh = tokenGroupQuestion({
      forbidden: [{ id: 'f1', sequences: ['shutdown'], penalty: 9 }],
    });

    expect(
      awarded(
        gradeAnswer({
          question: harsh,
          answer: { textAnswer: 'interface gi0/1\nshutdown' },
        }),
      ),
    ).toBe('0');
  });
});

describe('§ 6.7 missing answer', () => {
  it('scores NO_ANSWER when there is no answer row', () => {
    const result = gradeAnswer({
      question: question({
        type: 'SINGLE_CHOICE',
        options: [{ id: 'a', isCorrect: true }],
      }),
      answer: null,
    });

    expect(awarded(result)).toBe('0');
    expect(result.reason).toBe(ZERO_REASON.NO_ANSWER);
    expect(result.breakdown[0].ruleId).toBe('NO_ANSWER');
  });

  it('distinguishes NO_ANSWER from EMPTY', () => {
    const base = question({ type: 'SHORT_TEXT', accepted: [{ value: 'x' }] });

    expect(gradeAnswer({ question: base, answer: null }).reason).toBe(
      ZERO_REASON.NO_ANSWER,
    );
    expect(
      gradeAnswer({ question: base, answer: { textAnswer: '' } }).reason,
    ).toBe(ZERO_REASON.EMPTY);
  });
});

describe('invariants across every strategy', () => {
  const cases = [
    {
      label: 'single choice',
      question: question({
        type: 'SINGLE_CHOICE',
        points: '2.00',
        options: [{ id: 'a', isCorrect: true }],
      }),
      answers: [{ selectedOptionIds: ['a'] }, { selectedOptionIds: [] }, null],
    },
    {
      label: 'multiple choice proportional',
      question: question({
        type: 'MULTIPLE_CHOICE',
        points: '4.00',
        gradingConfig: {
          partialCredit: 'PROPORTIONAL',
          distractorPenalty: 'SUBTRACT_PER_WRONG',
        },
        options: [
          { id: 'A', isCorrect: true },
          { id: 'B', isCorrect: true },
          { id: 'D', isCorrect: false },
        ],
      }),
      answers: [
        { selectedOptionIds: ['A'] },
        { selectedOptionIds: ['D'] },
        { selectedOptionIds: ['A', 'D'] },
        null,
      ],
    },
    {
      label: 'short text',
      question: question({
        type: 'SHORT_TEXT',
        points: '3.00',
        accepted: [{ value: 'a' }],
      }),
      answers: [
        { textAnswer: 'a' },
        { textAnswer: 'b' },
        { textAnswer: '' },
        null,
      ],
    },
    {
      label: 'token groups',
      question: tokenGroupQuestion({
        groups: [{ id: 'g1', points: 6, anyOf: ['no shutdown'] }],
        forbidden: [{ id: 'f1', sequences: ['shutdown'], penalty: 20 }],
      }),
      answers: [
        { textAnswer: 'no shutdown' },
        { textAnswer: 'shutdown' },
        { textAnswer: '' },
        null,
      ],
    },
    {
      label: 'token groups with complete coverage',
      question: tokenGroupQuestion({ allowExtraTokens: false }),
      answers: [
        { textAnswer: FULL },
        { textAnswer: 'enable\n' + FULL },
        { textAnswer: '' },
        null,
      ],
    },
  ];

  for (const entry of cases) {
    it(`keeps 0 <= awarded <= points for ${entry.label}`, () => {
      const ceiling = new Decimal(entry.question.points);

      for (const answer of entry.answers) {
        const result = gradeAnswer({ question: entry.question, answer });

        expect(result.awarded.isNegative()).toBe(false);
        expect(result.awarded.greaterThan(ceiling)).toBe(false);
        expect(Decimal.isDecimal(result.awarded)).toBe(true);
        expect(result.awarded.decimalPlaces()).toBeLessThanOrEqual(2);
      }
    });
  }

  it('a group weight above the question ceiling is clamped down', () => {
    // The group is worth 6 but the question is worth 2, so the ceiling applies.
    const overshoot = {
      ...tokenGroupQuestion({
        groups: [{ id: 'g1', points: 6, anyOf: ['no shutdown'] }],
      }),
      points: '2.00',
    };

    expect(
      awarded(
        gradeAnswer({
          question: overshoot,
          answer: { textAnswer: 'no shutdown' },
        }),
      ),
    ).toBe('2');
  });
});

describe('cover search budget — the exhaustion contract', () => {
  /**
   * `COVER_SEARCH_EXHAUSTED` is a **failure to decide**, not a score. These tests
   * pin the engine contract that the future submit path depends on: exhaustion is
   * reported as its own outcome, with `awarded` at zero but a distinct `reason`,
   * so a storage consumer can abort instead of persisting a silent `0`
   * (`business_rules.md` § 6.6 step 2a).
   */

  const tie = question({
    type: 'CISCO_CLI',
    points: '3.00',
    gradingConfig: {
      matchMode: 'TOKEN_GROUPS',
      allowExtraTokens: false,
      groups: [
        { id: 'g1', points: 1, anyOf: ['a'] },
        { id: 'g2', points: 1, anyOf: ['b'] },
        { id: 'g3', points: 1, anyOf: ['a b'] },
      ],
    },
  });

  it('findBestCover reports exhaustion instead of a partial cover', () => {
    const result = findBestCover({
      tokens: ['a', 'b'],
      groups: tie.gradingConfig.groups,
      stateLimit: 1,
    });

    expect(result.exhausted).toBe(true);
    expect(result.cover).toBeNull();
    expect(result.points.toString()).toBe('0');
  });

  it('the same search completes under the production budget', () => {
    const result = findBestCover({
      tokens: ['a', 'b'],
      groups: tie.gradingConfig.groups,
    });

    expect(result.exhausted).toBe(false);
    expect(result.cover).not.toBeNull();
    expect(result.states).toBeLessThan(COVER_STATE_LIMIT);
  });

  it('gradeAnswer surfaces exhaustion as its own reason, never as a plain zero', () => {
    const exhausted = gradeAnswer({
      question: tie,
      answer: { textAnswer: 'a b' },
      coverStateLimit: 1,
    });

    expect(exhausted.reason).toBe(ZERO_REASON.COVER_SEARCH_EXHAUSTED);
    // Distinct from the ordinary "everything was wrong" outcomes.
    expect(exhausted.reason).not.toBe(ZERO_REASON.COVER_INCOMPLETE);
    expect(exhausted.reason).not.toBe(ZERO_REASON.EMPTY);
    expect(exhausted.reason).not.toBe(ZERO_REASON.NO_ANSWER);
    expect(awarded(exhausted)).toBe('0');
    expect(exhausted.breakdown[0].ruleId).toBe('COVER_SEARCH_EXHAUSTED');

    // The same answer scores normally when the budget is not tripped, which is
    // what makes the exhausted result unambiguous.
    const scored = gradeAnswer({
      question: tie,
      answer: { textAnswer: 'a b' },
    });
    expect(scored.reason).toBeNull();
    expect(awarded(scored)).toBe('2');
  });
});
