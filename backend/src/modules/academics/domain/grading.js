import { Prisma } from '@prisma/client';

/**
 * Converts a points value to integer hundredths.
 *
 * The bound in the cover search compares and sums points at every visited node,
 * so it works in cents: `points` is `Decimal(6,2)`, which makes `points * 100` a
 * whole number below `10^6`, and a cover sums at most `QUESTION_GROUPS_MAX` (20)
 * of them — far inside the safe-integer range. The search therefore never touches
 * `Decimal` in its inner loop, and the result is rebuilt as a `Decimal` once.
 *
 * BR-6.8 holds: no float ever represents a score, the integers are exact, and the
 * returned `awarded`/`points` values are `Decimal`.
 *
 * @param {unknown} value
 * @returns {number}
 */
function toCents(value) {
  return Math.round(Number(toDecimal(value ?? 0)) * 100);
}

import { roundHalfUp2, toDecimal } from '../../../core/utils/serialize.js';
import { ANSWER_KIND, normalizeAcceptedAnswer } from './normalization.js';

const { Decimal } = Prisma;

/**
 * The pure grading engine — `business_rules.md` § 6.1 to § 6.6.
 *
 * ## Contract
 *
 * `gradeAnswer({ question, answer })` is synchronous, has no I/O, reads no
 * clock, and returns the shape § 6.1 names:
 *
 * ```js
 * { awarded: Decimal, strategy, breakdown: [{ ruleId, description, expected,
 *   actual, points, satisfied }] }
 * ```
 *
 * plus `reason`, which § 6.5 and § 6.7 both refer to (`EMPTY`, `NO_ANSWER`) but
 * § 6.1's sketch omits. It is `null` for an ordinary right/wrong decision.
 *
 * ## What it never does
 *
 * - No client-supplied points: `question.points` is the only source of a ceiling
 *   and the config is the only source of weights (BR-6.6).
 * - No semantic, fuzzy or parser-based matching; no command execution; no token
 *   reordering or removal (§ 6.6's table of rejected approaches).
 * - No comment stripping — withdrawn (§ 6.6 step 5).
 * - No floating point (BR-6.8): every value is a `Decimal`, and rounding happens
 *   only at the two boundaries § 6.4 and § 6.6 step 5 name.
 *
 * ## Stored vs recomputed accepted answers
 *
 * § 6.5 writes the rule as `normalize(a.value) === N`, so this module normalizes
 * the authored value through the same `normalization.js` used to write
 * `AcceptedAnswer.normalizedValue`. The stored column is the persisted copy of
 * exactly this computation; recomputing keeps the engine independent of any
 * stale row.
 */

/** Bumped whenever a decision in this file changes; stored per grade (BR-6.7). */
export const GRADING_ENGINE_VERSION = 1;

/** Registered strategies, one per supported question type (§ 6.1). */
export const STRATEGY = Object.freeze({
  SINGLE_CHOICE: 'SINGLE_CHOICE_V1',
  TRUE_FALSE: 'TRUE_FALSE_V1',
  MULTIPLE_CHOICE: 'MULTIPLE_CHOICE_V1',
  SHORT_TEXT: 'SHORT_TEXT_V1',
  COMMAND_EXACT_ONE_OF: 'COMMAND_EXACT_ONE_OF_V1',
  COMMAND_TOKEN_GROUPS: 'COMMAND_TOKEN_GROUPS_V1',
});

/** Why a question scored zero, when the reason is not "the answer was wrong". */
export const ZERO_REASON = Object.freeze({
  /** No `Answer` row for this question (§ 6.7). */
  NO_ANSWER: 'NO_ANSWER',
  /** The answer was present but empty after normalization (§ 6.5). */
  EMPTY: 'EMPTY',
  /**
   * allowExtraTokens = false and the answer is not exactly covered by group
   * alternatives — a gap, an overlap, or a token outside every alternative
   * (§ 6.6 step 2a). No group counts in that case.
   */
  COVER_INCOMPLETE: 'COVER_INCOMPLETE',
  /**
   * The bounded cover search hit its state budget, so nothing was guessed.
   * Unreachable once a submit-time answer-length bound exists.
   */
  COVER_SEARCH_EXHAUSTED: 'COVER_SEARCH_EXHAUSTED',
});

/** Documented defaults. Absent keys fall back to these and nothing else. */
const DEFAULT_PARTIAL_CREDIT = 'ALL_OR_NOTHING';
const DEFAULT_DISTRACTOR_PENALTY = 'NONE';

/**
/**
 * Hard ceiling on the cover search (§ 6.6 step 2a), counted in **nodes**, not
 * states: the search is branch and bound, so what costs is the number of states
 * it visits, not a table it fills.
 *
 * Exactly covering a token sequence with the highest-scoring set of alternatives
 * is a weighted exact cover, so the walk cannot simply be greedy. The bound that
 * keeps it cheap is admissible — each group contributes its points at most once,
 * so the unused groups that still have a viable start cap any completion.
 *
 * A realistic config settles in a few dozen nodes: the dense 20-group x
 * 20-alternative case over a 60-token answer stops at **121 nodes / ~1.2 ms**
 * median (`scripts/bench-cover.mjs`). That is not a proof for every shape —
 * `scripts/bench-cover-bound.mjs` shows other answer sizes reaching the ceiling —
 * because the student answer still has **no length bound in the codebase**
 * (submission is not implemented). The guard is therefore a real limit, not a
 * formality; tripping it yields `COVER_SEARCH_EXHAUSTED`, which the submit path
 * must treat as an abort, never as a score of zero.
 */
export const COVER_STATE_LIMIT = 500000;

/** Choice types that compare selected option ids (§ 6.3). */
const SINGLE_SELECT = Object.freeze(['SINGLE_CHOICE', 'TRUE_FALSE']);

/** Command types that compare normalized text (§ 6.6). */
const COMMAND_TYPES = Object.freeze(['POWERSHELL', 'LINUX_SHELL', 'CISCO_CLI']);

/**
 * @param {unknown} value
 * @returns {string}
 */
const asText = (value) => (typeof value === 'string' ? value : '');

/**
 * @param {unknown} value
 * @returns {unknown[]}
 */
const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * The ceiling and the weights both come from the question, never the caller.
 *
 * @param {unknown} value
 * @returns {InstanceType<typeof Decimal>}
 */
function pointsOf(value) {
  const points = toDecimal(value ?? 0);
  return points.isNegative() ? new Decimal(0) : points;
}

/**
 * `0 ≤ awarded ≤ ceiling` (BR-6.1). Applied to every strategy, including the
 * ones whose arithmetic cannot go negative, so the invariant holds in one place.
 *
 * @param {InstanceType<typeof Decimal>} awarded
 * @param {InstanceType<typeof Decimal>} ceiling
 * @returns {InstanceType<typeof Decimal>}
 */
function clampAwarded(awarded, ceiling) {
  if (awarded.isNegative()) return new Decimal(0);
  return awarded.greaterThan(ceiling) ? ceiling : awarded;
}

/**
 * One line of the audit trail (BR-6.2, BR-6.13).
 *
 * @param {object} entry
 * @returns {object}
 */
function rule({ ruleId, description, expected, actual, points, satisfied }) {
  return { ruleId, description, expected, actual, points, satisfied };
}

/**
 * The option ids the student selected, and the normalized text they typed.
 *
 * @param {{ selectedOptionIds?: unknown[], textAnswer?: unknown }|null|undefined} answer
 * @returns {{ selected: string[], text: string }}
 */
function readAnswer(answer) {
  const selected = asArray(answer?.selectedOptionIds)
    .filter((id) => typeof id === 'string' && id.length > 0)
    .sort();

  return { selected, text: asText(answer?.textAnswer) };
}

/**
 * § 6.3 — single choice and true/false.
 *
 * `awarded = (|S| === 1 && S ⊆ C) ? points : 0`. No partial credit exists or is
 * configurable, so the config is deliberately not read here.
 *
 * @param {object} params
 * @returns {object}
 */
function gradeSingleSelect({ question, answer, ceiling }) {
  const correct = asArray(question.options)
    .filter((option) => option?.isCorrect === true)
    .map((option) => option.id)
    .sort();
  const { selected } = answer;

  const isSingle = selected.length === 1;
  const isCorrect =
    isSingle && correct.length === 1 && selected[0] === correct[0];
  const awarded = isCorrect ? ceiling : new Decimal(0);

  return {
    awarded,
    strategy: STRATEGY[question.type] ?? STRATEGY.SINGLE_CHOICE,
    reason: null,
    breakdown: [
      rule({
        ruleId: 'EXACTLY_ONE_CORRECT_OPTION',
        description:
          'Exactly one option is correct and the student selected exactly that one',
        expected: correct,
        actual: selected,
        points: awarded,
        satisfied: isCorrect,
      }),
    ],
  };
}

/**
 * § 6.4 — multiple choice, whole-or-nothing or proportional.
 *
 * ```
 * S+ = S ∩ C        S- = S \ C
 * ALL_OR_NOTHING : awarded = (S+ === C && S- === ∅) ? points : 0
 * PROPORTIONAL   : base = points × |S+| / |C|
 *                  SUBTRACT_PER_WRONG → points × (|S+| − |S-|) / |C|
 *                  awarded = clamp(round(awarded, 2), 0, points)
 * ```
 *
 * @param {object} params
 * @returns {object}
 */
function gradeMultipleChoice({ question, answer, ceiling, config }) {
  const correct = asArray(question.options)
    .filter((option) => option?.isCorrect === true)
    .map((option) => option.id)
    .sort();
  const { selected } = answer;

  const correctSet = new Set(correct);
  const hit = selected.filter((id) => correctSet.has(id));
  const wrong = selected.filter((id) => !correctSet.has(id));

  const partialCredit = config.partialCredit ?? DEFAULT_PARTIAL_CREDIT;
  const distractorPenalty =
    config.distractorPenalty ?? DEFAULT_DISTRACTOR_PENALTY;

  // A question with no correct option cannot award anything; publish refuses it,
  // so this is defensive rather than a grading policy.
  if (correct.length === 0) {
    return {
      awarded: new Decimal(0),
      strategy: STRATEGY.MULTIPLE_CHOICE,
      reason: null,
      breakdown: [
        rule({
          ruleId: 'NO_CORRECT_OPTION',
          description: 'The question declares no correct option',
          expected: [],
          actual: selected,
          points: new Decimal(0),
          satisfied: false,
        }),
      ],
    };
  }

  if (partialCredit === 'ALL_OR_NOTHING') {
    const satisfied = hit.length === correct.length && wrong.length === 0;
    const awarded = satisfied ? ceiling : new Decimal(0);

    return {
      awarded,
      strategy: STRATEGY.MULTIPLE_CHOICE,
      reason: null,
      breakdown: [
        rule({
          ruleId: 'ALL_OR_NOTHING',
          description:
            'Every correct option is selected and no incorrect option is',
          expected: correct,
          actual: selected,
          points: awarded,
          satisfied,
        }),
      ],
    };
  }

  // PROPORTIONAL
  const count = new Decimal(correct.length);
  const numerator =
    distractorPenalty === 'SUBTRACT_PER_WRONG'
      ? new Decimal(hit.length).minus(wrong.length)
      : new Decimal(hit.length);

  const exact = ceiling.times(numerator).dividedBy(count);
  const rounded = roundHalfUp2(exact);

  return {
    awarded: clampAwarded(rounded, ceiling),
    strategy: STRATEGY.MULTIPLE_CHOICE,
    reason: null,
    breakdown: [
      rule({
        ruleId: 'CORRECT_HITS',
        description: 'Correct options selected, out of the correct set',
        expected: correct,
        actual: hit.length,
        points: new Decimal(hit.length),
        satisfied: hit.length === correct.length,
      }),
      rule({
        ruleId: 'DISTRACTOR_PENALTY',
        description:
          distractorPenalty === 'SUBTRACT_PER_WRONG'
            ? 'Each wrong selection subtracts one correct hit'
            : 'Wrong selections do not affect the score',
        expected: distractorPenalty,
        actual: wrong.length,
        points: new Decimal(wrong.length).negated(),
        satisfied: wrong.length === 0,
      }),
      rule({
        ruleId: 'PROPORTIONAL_AWARD',
        description:
          'points × (hits − wrongs) / correct, rounded half-up and clamped',
        expected: `0..${ceiling.toString()}`,
        actual: exact.toString(),
        points: clampAwarded(rounded, ceiling),
        satisfied: clampAwarded(rounded, ceiling).greaterThan(0),
      }),
    ],
  };
}

/**
 * The frozen accepted forms of a written question, normalized under its config.
 *
 * @param {object} question
 * @returns {string[]}
 */
function acceptedForms(question) {
  const kind = COMMAND_TYPES.includes(question.type)
    ? ANSWER_KIND.COMMAND
    : ANSWER_KIND.TEXT;

  return asArray(question.accepted)
    .map((entry) =>
      normalizeAcceptedAnswer({
        kind,
        value: entry?.value,
        gradingConfig: question.gradingConfig,
      }),
    )
    .filter((form) => form.length > 0);
}

/**
 * § 6.5 — short text, exact after normalization.
 *
 * `awarded = accepted.some(a => normalize(a.value) === N) ? points : 0`, and an
 * answer that normalizes to nothing scores zero with `reason: 'EMPTY'`.
 *
 * @param {object} params
 * @returns {object}
 */
function gradeShortText({ question, answer, ceiling }) {
  const actual = normalizeAcceptedAnswer({
    kind: ANSWER_KIND.TEXT,
    value: answer.text,
    gradingConfig: question.gradingConfig,
  });
  const forms = acceptedForms(question);

  if (actual.length === 0) {
    return {
      awarded: new Decimal(0),
      strategy: STRATEGY.SHORT_TEXT,
      reason: ZERO_REASON.EMPTY,
      breakdown: [
        rule({
          ruleId: 'EMPTY',
          description: 'The answer is empty after normalization',
          expected: forms,
          actual,
          points: new Decimal(0),
          satisfied: false,
        }),
      ],
    };
  }

  const satisfied = forms.includes(actual);
  const awarded = satisfied ? ceiling : new Decimal(0);

  return {
    awarded,
    strategy: STRATEGY.SHORT_TEXT,
    reason: null,
    breakdown: [
      rule({
        ruleId: 'EXACT_AFTER_NORMALIZATION',
        description:
          'The answer matches one accepted form exactly after normalization',
        expected: forms,
        actual,
        points: awarded,
        satisfied,
      }),
    ],
  };
}

/**
 * Splits a normalized command into tokens (§ 6.6 step 1).
 *
 * Quoted runs stay together so `banner motd "hello world"` is three tokens, not
 * four. Nothing else is merged, split, reordered or dropped.
 *
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  const tokens = [];
  let current = '';
  let quote = null;

  for (const character of text) {
    if (quote) {
      if (character === quote) quote = null;
      else current += character;
      continue;
    }

    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }

    if (/\s/.test(character)) {
      if (current.length > 0) tokens.push(current);
      current = '';
      continue;
    }

    current += character;
  }

  if (current.length > 0) tokens.push(current);
  return tokens;
}

/**
 * Every contiguous occurrence of `needle` in `haystack`, as start indices.
 *
 * Coverage needs spans, not a yes/no answer, and the forbidden rule needs to
 * know whether an occurrence lives *inside* a chosen span or outside it.
 *
 * @param {string[]} haystack
 * @param {string[]} needle
 * @returns {number[]}
 */
function findRuns(haystack, needle) {
  const starts = [];
  if (needle.length === 0) return starts;

  for (let start = 0; start + needle.length <= haystack.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < needle.length; offset += 1) {
      if (haystack[start + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) starts.push(start);
  }

  return starts;
}

/**
 * The alternatives of a forbidden rule. The schema accepts both spellings; the
 * worked example uses `sequences`.
 *
 * @param {object} entry
 * @returns {string[]}
 */
function forbiddenPatterns(entry) {
  const list = Array.isArray(entry?.sequences)
    ? entry.sequences
    : asArray(entry?.patterns);
  return list.filter((item) => typeof item === 'string' && item.length > 0);
}

/**
 * One candidate placement: group `groupIndex` covers `[start, start + length)`.
 *
 * @typedef {{ groupIndex: number, start: number, length: number, points: Decimal }} Placement
 */

/**
 * A deterministic total order on placements, applied span by span from the left.
 *
 * The owner's rule: earlier start wins, then the longer span, then the group's
 * position in `groups`. Because a cover is a partition of `0..N-1`, comparing
 * placements in start order compares the covers themselves, so the comparator is
 * total and the chosen cover is unique.
 *
 * @param {Placement} a
 * @param {Placement} b
 * @returns {number} negative when `a` should win
 */
function comparePlacement(a, b) {
  if (a.start !== b.start) return a.start - b.start;
  if (a.length !== b.length) return b.length - a.length;
  return a.groupIndex - b.groupIndex;
}

/**
 * The highest-scoring exact cover of the answer by group alternatives.
 *
 * `business_rules.md` § 6.6 step 2a: every token position covered exactly once,
 * no overlap, no gap, each group used at most once. Any subset of groups may form
 * the cover, which is what keeps partial credit possible.
 *
 * ## Why a search, and why it is bounded
 * The search is **branch and bound**. The bound is cheap and admissible: a group
 * contributes its points at most once, so `score so far + points of every unused
 * group that still has an alternative starting at or after this position` is an
 * upper limit on any completion. Descending in the deterministic comparator order
 * finds a complete cover almost immediately, and that incumbent then prunes
 * nearly everything — the dense 20-group x 20-alternative case over a 60-token
 * answer settles at 121 nodes in about a millisecond.
 *
 * Node counts, not table sizes, are what the budget limits, so `states` in the
 * return value counts nodes visited.
 *
 * The node count is capped by `stateLimit`. Tripping it is reported, never
 * guessed around.
 *
 * @param {object} params
 * @param {string[]} params.tokens
 * @param {Array<{ id?: string, points?: unknown, anyOf?: unknown[] }>} params.groups
 * @param {number} [params.stateLimit] override for measurement; defaults to
 *   `COVER_STATE_LIMIT`
 * @returns {{ cover: Placement[]|null, points: InstanceType<typeof Decimal>,
 *   states: number, exhausted: boolean }}
 */
export function findBestCover({
  tokens = [],
  groups = [],
  stateLimit = COVER_STATE_LIMIT,
} = {}) {
  const count = tokens.length;
  const groupCount = groups.length;

  if (count === 0) {
    return { cover: [], points: new Decimal(0), states: 0, exhausted: false };
  }

  /** @type {Array<Array<Placement & { cents: number }>>} */
  const placementsByStart = Array.from({ length: count }, () => []);
  const cents = new Array(groupCount).fill(0);
  const lastStart = new Array(groupCount).fill(-1);

  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    const group = groups[groupIndex];
    const groupCents = toCents(group?.points);
    cents[groupIndex] = groupCents;

    for (const alternative of asArray(group?.anyOf)) {
      const needle = tokenize(asText(alternative));
      if (needle.length === 0) continue;

      for (const start of findRuns(tokens, needle)) {
        if (start + needle.length > count) continue;

        placementsByStart[start].push({
          groupIndex,
          start,
          length: needle.length,
          points: toDecimal(group?.points ?? 0),
          cents: groupCents,
        });

        if (start > lastStart[groupIndex]) lastStart[groupIndex] = start;
      }
    }
  }

  for (const list of placementsByStart) {
    list.sort(comparePlacement);
  }

  let nodes = 0;
  let exhausted = false;
  let bestScore = -1;
  let bestCover = null;
  const path = [];

  /**
   * The most this branch could still add: each unused group contributes its
   * points at most once, and only if it has an alternative starting at or after
   * `position`.
   *
   * @param {number} position
   * @param {number} mask
   * @returns {number}
   */
  function upperBound(position, mask) {
    let total = 0;
    for (let group = 0; group < groupCount; group += 1) {
      if (lastStart[group] < position) continue;
      const bit = 2 ** group;
      if (mask >= bit && Math.floor(mask / bit) % 2 === 1) continue;
      total += cents[group];
    }
    return total;
  }

  /**
   * @param {number} position
   * @param {number} mask
   * @param {number} score
   */
  function walk(position, mask, score) {
    if (exhausted) return;

    nodes += 1;
    if (nodes > stateLimit) {
      exhausted = true;
      return;
    }

    if (position === count) {
      if (score > bestScore) {
        bestScore = score;
        bestCover = path.slice();
      }
      return;
    }

    // `<=` is safe: the first cover reaching the winning score is already the
    // comparator-preferred one, so a branch that can only tie cannot win.
    if (score + upperBound(position, mask) <= bestScore) return;

    for (const placement of placementsByStart[position]) {
      const bit = 2 ** placement.groupIndex;
      if (mask >= bit && Math.floor(mask / bit) % 2 === 1) continue;

      path.push(placement);
      walk(position + placement.length, mask + bit, score + placement.cents);
      path.pop();

      if (exhausted) return;
    }
  }

  walk(0, 0, 0);

  if (exhausted) {
    return {
      cover: null,
      points: new Decimal(0),
      states: nodes,
      exhausted: true,
    };
  }

  if (!bestCover) {
    return {
      cover: null,
      points: new Decimal(0),
      states: nodes,
      exhausted: false,
    };
  }

  return {
    cover: bestCover,
    points: new Decimal(bestScore).dividedBy(100),
    states: nodes,
    exhausted: false,
  };
}

/**
 * Is `[start, start + length)` fully inside any of `spans`?
 *
 * @param {number} start
 * @param {number} length
 * @param {Array<{ start: number, length: number }>} spans
 * @returns {boolean}
 */
function isInsideAnySpan(start, length, spans) {
  return spans.some(
    (span) => start >= span.start && start + length <= span.start + span.length,
  );
}

/**
 * § 6.6 Mode A — `EXACT_ONE_OF`.
 *
 * @param {object} params
 * @returns {object}
 */
function gradeCommandExact({ question, answer, ceiling }) {
  const actual = normalizeAcceptedAnswer({
    kind: ANSWER_KIND.COMMAND,
    value: answer.text,
    gradingConfig: question.gradingConfig,
  });
  const forms = acceptedForms(question);

  if (actual.length === 0) {
    return {
      awarded: new Decimal(0),
      strategy: STRATEGY.COMMAND_EXACT_ONE_OF,
      reason: ZERO_REASON.EMPTY,
      breakdown: [
        rule({
          ruleId: 'EMPTY',
          description: 'The command is empty after normalization',
          expected: forms,
          actual,
          points: new Decimal(0),
          satisfied: false,
        }),
      ],
    };
  }

  const satisfied = forms.includes(actual);
  const awarded = satisfied ? ceiling : new Decimal(0);

  return {
    awarded,
    strategy: STRATEGY.COMMAND_EXACT_ONE_OF,
    reason: null,
    breakdown: [
      rule({
        ruleId: 'EXACT_ONE_OF',
        description:
          'The command matches one accepted form exactly after normalization',
        expected: forms,
        actual,
        points: awarded,
        satisfied,
      }),
    ],
  };
}

/**
 * § 6.6 Mode B — `TOKEN_GROUPS`.
 *
 * ```
 * awarded = Σ points(group satisfied)
 * awarded -= penalty(rule) for each forbidden rule with an external occurrence  // once
 * awarded = clamp(round(awarded, 2), 0, points)
 * ```
 *
 * Two modes share this code because they differ only in how a group is judged:
 *
 * - `allowExtraTokens` true or absent: each group is satisfied when its
 *   alternative appears anywhere as a contiguous, ordered run, and tokens around
 *   it are ignored. The run recorded for that group is its **left-most**
 *   occurrence, which is what decides whether a forbidden occurrence counts as
 *   "inside an accepted alternative".
 * - `allowExtraTokens === false`: the satisfied groups must exactly partition the
 *   answer (`findBestCover`), so a stray token, a gap or an overlap means no
 *   group is satisfied at all and the answer scores zero with
 *   `reason: COVER_INCOMPLETE`.
 *
 * @param {object} params
 * @returns {object}
 */
function gradeTokenGroups({ question, answer, ceiling, config, stateLimit }) {
  const actual = normalizeAcceptedAnswer({
    kind: ANSWER_KIND.COMMAND,
    value: answer.text,
    gradingConfig: question.gradingConfig,
  });
  const tokens = tokenize(actual);
  const groups = asArray(config.groups);

  if (tokens.length === 0) {
    return {
      awarded: new Decimal(0),
      strategy: STRATEGY.COMMAND_TOKEN_GROUPS,
      reason: ZERO_REASON.EMPTY,
      breakdown: [
        rule({
          ruleId: 'EMPTY',
          description: 'The command is empty after normalization',
          expected: groups.map((group) => group?.id),
          actual: [],
          points: new Decimal(0),
          satisfied: false,
        }),
      ],
    };
  }

  const requireCover = config.allowExtraTokens === false;
  let spans = [];
  let satisfiedIndexes = new Set();
  let sum = new Decimal(0);
  let coverageFailure = null;

  if (requireCover) {
    const best = findBestCover({ tokens, groups, stateLimit });

    if (best.exhausted) {
      return {
        awarded: new Decimal(0),
        strategy: STRATEGY.COMMAND_TOKEN_GROUPS,
        reason: ZERO_REASON.COVER_SEARCH_EXHAUSTED,
        breakdown: [
          rule({
            ruleId: 'COVER_SEARCH_EXHAUSTED',
            description:
              'The cover search hit its state budget, so no score is guessed',
            expected: groups.map((group) => group?.id),
            actual: tokens,
            points: new Decimal(0),
            satisfied: false,
          }),
        ],
      };
    }

    if (!best.cover) {
      coverageFailure =
        'The answer is not exactly covered by group alternatives (a gap, an overlap, or a token outside every alternative)';
    } else {
      spans = best.cover.map((placement) => ({
        start: placement.start,
        length: placement.length,
      }));
      satisfiedIndexes = new Set(
        best.cover.map((placement) => placement.groupIndex),
      );
      sum = best.points;
    }
  } else {
    for (let index = 0; index < groups.length; index += 1) {
      const alternatives = asArray(groups[index]?.anyOf);
      let hit = null;

      // Every matching run of every alternative, then one deterministic choice:
      // earliest start, then the longest span. Picking the first alternative that
      // happens to match would make the recorded span — and therefore the
      // forbidden verdict — depend on the order the teacher typed `anyOf` in.
      for (const alternative of alternatives) {
        const needle = tokenize(asText(alternative));
        for (const start of findRuns(tokens, needle)) {
          const candidate = { start, length: needle.length };
          if (
            !hit ||
            candidate.start < hit.start ||
            (candidate.start === hit.start && candidate.length > hit.length)
          ) {
            hit = candidate;
          }
        }
      }

      if (!hit) continue;

      satisfiedIndexes.add(index);
      spans.push(hit);
      sum = sum.plus(toDecimal(groups[index]?.points ?? 0));
    }
  }

  const breakdown = [];

  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    const satisfied = satisfiedIndexes.has(index);
    const weight = toDecimal(group?.points ?? 0);

    breakdown.push(
      rule({
        ruleId: 'GROUP',
        description: `Group ${asText(group?.id) || '?'} is satisfied when an accepted form covers it${requireCover ? ' inside an exact cover of the answer' : ' anywhere in the answer'}`,
        // Sorted so the breakdown does not depend on the order the teacher
        // typed anyOf; the verdict must not either.
        expected: asArray(group?.anyOf).slice().sort(),
        actual: satisfied ? tokens : null,
        points: satisfied ? weight : new Decimal(0),
        satisfied,
      }),
    );
  }

  if (coverageFailure) {
    breakdown.push(
      rule({
        ruleId: 'COVER_INCOMPLETE',
        description: coverageFailure,
        expected:
          'Every token position covered exactly once by group alternatives',
        actual: tokens,
        points: new Decimal(0),
        satisfied: false,
      }),
    );
  }

  let penaltyTotal = new Decimal(0);

  for (const entry of asArray(config.forbidden)) {
    const patterns = forbiddenPatterns(entry);
    const penalty = toDecimal(entry?.penalty ?? 0);

    // A rule is external when at least one of its occurrences is not fully
    // covered by a satisfied group's chosen span. One external occurrence is
    // enough, and any number of them still charges once.
    const external = patterns.some((pattern) => {
      const needle = tokenize(pattern);
      return findRuns(tokens, needle).some(
        (start) => !isInsideAnySpan(start, needle.length, spans),
      );
    });

    if (external) penaltyTotal = penaltyTotal.plus(penalty);

    breakdown.push(
      rule({
        ruleId: 'FORBIDDEN',
        description: `Forbidden sequence ${asText(entry?.id) || '?'} is charged once when it occurs outside the satisfied alternatives, and not at all when every occurrence is inside one`,
        expected: patterns.slice().sort(),
        actual: tokens,
        points: external ? penalty.negated() : new Decimal(0),
        satisfied: !external,
      }),
    );
  }

  const exact = sum.minus(penaltyTotal);
  const rounded = roundHalfUp2(exact);

  return {
    awarded: clampAwarded(rounded, ceiling),
    strategy: STRATEGY.COMMAND_TOKEN_GROUPS,
    reason: coverageFailure ? ZERO_REASON.COVER_INCOMPLETE : null,
    breakdown,
  };
}
/**
 * Grades one answer. Pure, synchronous, no I/O, no clock (§ 6.1).
 *
 * @param {object} input
 * @param {object} input.question frozen version content: `type`, `points`,
 *   `gradingConfig`, `options`, `accepted`
 * @param {{ selectedOptionIds?: string[], textAnswer?: string }|null} [input.answer]
 *   `null` means no answer row exists, which is `NO_ANSWER` (§ 6.7)
 * @returns {{ awarded: InstanceType<typeof Decimal>, strategy: string,
 *   reason: string|null, breakdown: object[] }}
 * @throws {Error} when the question type has no registered strategy
 */
export function gradeAnswer({ question, answer, coverStateLimit } = {}) {
  if (!question || typeof question.type !== 'string') {
    throw new Error('gradeAnswer requires a question with a type');
  }

  const ceiling = pointsOf(question.points);
  const config = question.gradingConfig ?? {};

  // No answer row at all is not the same as an empty one: § 6.7 gives it its own
  // reason so the result view can tell "skipped" from "left blank".
  if (answer === null || answer === undefined) {
    return {
      awarded: new Decimal(0),
      strategy: strategyFor(question, config),
      reason: ZERO_REASON.NO_ANSWER,
      breakdown: [
        rule({
          ruleId: 'NO_ANSWER',
          description: 'The student did not answer this question',
          expected: asArray(question.accepted).map((entry) => entry?.value),
          actual: null,
          points: new Decimal(0),
          satisfied: false,
        }),
      ],
    };
  }

  const read = readAnswer(answer);

  if (question.type === 'MULTIPLE_CHOICE') {
    return gradeMultipleChoice({ question, answer: read, ceiling, config });
  }

  if (SINGLE_SELECT.includes(question.type)) {
    return gradeSingleSelect({ question, answer: read, ceiling });
  }

  if (question.type === 'SHORT_TEXT') {
    return gradeShortText({ question, answer: read, ceiling });
  }

  if (COMMAND_TYPES.includes(question.type)) {
    return config.matchMode === 'TOKEN_GROUPS'
      ? gradeTokenGroups({
          question,
          answer: read,
          ceiling,
          config,
          stateLimit: coverStateLimit ?? COVER_STATE_LIMIT,
        })
      : gradeCommandExact({ question, answer: read, ceiling });
  }

  throw new Error(
    `No grading strategy is registered for question type ${question.type}`,
  );
}

/**
 * The strategy name a result carries, decided before the branch so `NO_ANSWER`
 * still reports which strategy would have run.
 *
 * @param {object} question
 * @param {Record<string, unknown>} config
 * @returns {string}
 */
function strategyFor(question, config) {
  if (question.type === 'MULTIPLE_CHOICE') return STRATEGY.MULTIPLE_CHOICE;
  if (SINGLE_SELECT.includes(question.type)) {
    return STRATEGY[question.type];
  }
  if (question.type === 'SHORT_TEXT') return STRATEGY.SHORT_TEXT;
  if (COMMAND_TYPES.includes(question.type)) {
    return config.matchMode === 'TOKEN_GROUPS'
      ? STRATEGY.COMMAND_TOKEN_GROUPS
      : STRATEGY.COMMAND_EXACT_ONE_OF;
  }
  return 'UNREGISTERED';
}
