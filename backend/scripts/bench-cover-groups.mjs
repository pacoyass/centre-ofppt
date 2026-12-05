import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Worst-case cover measurement for `groups` 1..10, inside the approved authoring
 * limits.
 *
 * Budget: **production** `COVER_STATE_LIMIT` (500 000) everywhere.
 *
 * Limits held fixed, as approved on 2026-12-02:
 *   - every `anyOf` string ≤ 500 characters  (`AUTHORING_LIMITS.ANYOF_MAX_CHARS`)
 *   - every student answer ≤ 2000 characters (`ANSWER_MAX_CHARS`, the value
 *     recorded for the future submit schema)
 *   - 20 alternatives per group (`QUESTION_ANYOF_MAX`)
 *   - ~6 characters per CLI-style token, so 500 chars ≈ 83 tokens and
 *     2000 chars ≈ 333 tokens
 *
 * ## Why these shapes are adversarial
 *
 * Exhaustion is driven by *branching*, not by size: many short alternatives that
 * start at many positions over a long answer. Alternatives of one token are the
 * extreme case — every position offers a placement — so they are measured first.
 * Longer alternatives are included because they are cheap in the search but
 * expensive to tokenize, which the earlier grid already established.
 *
 * Run from `backend/`: `node scripts/bench-cover-groups.mjs [runs]`
 */

const CHARS_PER_TOKEN = 6;
const ALT_COUNT = 20;
const MAX_ALT_CHARS = 500;
const MAX_ANSWER_CHARS = 2000;
const MAX_ALT_TOKENS = Math.round(MAX_ALT_CHARS / CHARS_PER_TOKEN);
const MAX_ANSWER_TOKENS = Math.round(MAX_ANSWER_CHARS / CHARS_PER_TOKEN);

const runs = Number(process.argv[2] ?? 5);

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * An adversarial shape: distinct tokens, and every alternative is a short run
 * drawn from them, so placements overlap and the bound must prune hard.
 */
function build({ groups, answerTokens, altTokens, seed }) {
  const random = makeRandom(seed);
  const tokens = Array.from({ length: answerTokens }, (_, i) => `t${i}`);
  const built = [];

  for (let g = 0; g < groups; g += 1) {
    const anyOf = [];

    for (let a = 0; a < ALT_COUNT; a += 1) {
      const length = Math.min(altTokens, answerTokens);
      const span = Math.max(1, answerTokens - length + 1);
      const start = Math.floor(random() * span);
      anyOf.push(tokens.slice(start, start + length).join(' '));
    }

    built.push({ id: `g${g}`, points: 1, anyOf });
  }

  return { tokens, groups: built };
}

function measure(shape) {
  const started = process.hrtime.bigint();
  const result = findBestCover({ tokens: shape.tokens, groups: shape.groups });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;

  return {
    nodes: result.states,
    ms,
    exhausted: result.exhausted,
    found: result.cover !== null,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const ANSWER_TOKENS = [20, 60, 120, 200, MAX_ANSWER_TOKENS];
const ALT_TOKENS = [1, 2, 3];

console.log(
  `budget=${COVER_STATE_LIMIT} groups=1..10 alts/group=${ALT_COUNT} runs=${runs}`,
);
console.log(
  `limits: anyOf<=${MAX_ALT_CHARS}ch (~${MAX_ALT_TOKENS} tok) · answer<=${MAX_ANSWER_CHARS}ch (~${MAX_ANSWER_TOKENS} tok)`,
);

/** @type {Map<number, {worstMs:number, anyExhausted:boolean, exhaustedAt:number[]}>} */
const perGroup = new Map();
const allRows = [];

for (const groups of Array.from({ length: 10 }, (_, i) => i + 1)) {
  for (const answerTokens of ANSWER_TOKENS) {
    for (const altTokens of ALT_TOKENS) {
      // A single alternative cannot cover a longer answer unless it is the whole
      // answer, so skip combinations the search cannot explore meaningfully.
      if (altTokens > answerTokens) continue;

      const samples = [];
      let last = null;

      for (let run = 0; run < runs; run += 1) {
        last = measure(
          build({
            groups,
            answerTokens,
            altTokens,
            seed: groups * 100000 + answerTokens * 100 + altTokens * 10 + run,
          }),
        );
        samples.push(last.ms);
      }

      const row = {
        groups,
        answerTokens,
        altTokens,
        nodes: last.nodes,
        medianMs: median(samples),
        worstMs: Math.max(...samples),
        exhausted: last.exhausted,
        found: last.found,
      };
      allRows.push(row);

      const bucket = perGroup.get(groups) ?? {
        worstMs: 0,
        anyExhausted: false,
        exhaustedShapes: 0,
        maxNodes: 0,
      };
      bucket.worstMs = Math.max(bucket.worstMs, row.worstMs);
      bucket.maxNodes = Math.max(bucket.maxNodes, row.nodes);
      if (row.exhausted) {
        bucket.anyExhausted = true;
        bucket.exhaustedShapes += 1;
      }
      perGroup.set(groups, bucket);
    }
  }
}

console.log('\n### Exhausting shapes only');
console.log('groups  ansTok  altTok  nodes      medianMs  worstMs');
let exhaustedCount = 0;

for (const row of allRows.filter((entry) => entry.exhausted)) {
  exhaustedCount += 1;
  console.log(
    [
      String(row.groups).padEnd(7),
      String(row.answerTokens).padEnd(7),
      String(row.altTokens).padEnd(7),
      String(row.nodes).padEnd(10),
      row.medianMs.toFixed(2).padEnd(9),
      row.worstMs.toFixed(2),
    ].join('  '),
  );
}

if (exhaustedCount === 0) console.log('  (none)');

console.log('\n### Per group count');
console.log('groups  shapes  exhausted  maxNodes   worstMs');

for (const groups of Array.from({ length: 10 }, (_, i) => i + 1)) {
  const bucket = perGroup.get(groups);
  if (!bucket) continue;

  const shapes = allRows.filter((row) => row.groups === groups).length;

  console.log(
    [
      String(groups).padEnd(7),
      String(shapes).padEnd(7),
      String(bucket.exhaustedShapes).padEnd(10),
      String(bucket.maxNodes).padEnd(10),
      bucket.worstMs.toFixed(2),
    ].join('  '),
  );
}

const safeGroups = Array.from({ length: 10 }, (_, i) => i + 1).filter(
  (groups) => !perGroup.get(groups)?.anyExhausted,
);

console.log('\n### Verdict');
console.log(
  `  shapes measured       : ${allRows.length}`,
  `· exhausting: ${exhaustedCount}`,
);
console.log(
  `  group counts with no exhausting shape: ${
    safeGroups.length > 0 ? safeGroups.join(', ') : 'none'
  }`,
);

if (safeGroups.length === 0) {
  console.log(
    '  -> no group count in 1..10 guarantees safety inside the approved limits.',
  );
}
