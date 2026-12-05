import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Targeted repeat of the critical group counts found by
 * `bench-cover-groups.mjs`: 8, 9 and 10 groups, where the search approaches or
 * crosses the production budget. Nine runs per shape, so a single outlier cannot
 * decide the verdict.
 *
 * Run from `backend/`: `node scripts/bench-cover-critical.mjs`
 */

const CHARS_PER_TOKEN = 6;
const ALT_COUNT = 20;
const MAX_ALT_CHARS = 500;
const MAX_ANSWER_CHARS = 2000;
const MAX_ANSWER_TOKENS = Math.round(MAX_ANSWER_CHARS / CHARS_PER_TOKEN);

const RUNS = 9;
const GROUPS = [8, 9, 10];
const ANSWER_TOKENS = [20, 60, 120, 200, MAX_ANSWER_TOKENS];
const ALT_TOKENS = [1, 2, 3];

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function build({ groups, answerTokens, altTokens, seed }) {
  const random = makeRandom(seed);
  const tokens = Array.from({ length: answerTokens }, (_, i) => `t${i}`);
  const built = [];

  for (let g = 0; g < groups; g += 1) {
    const anyOf = [];
    const length = Math.min(altTokens, answerTokens);
    const span = Math.max(1, answerTokens - length + 1);

    for (let a = 0; a < ALT_COUNT; a += 1) {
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
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

console.log(
  `budget=${COVER_STATE_LIMIT} runs=${RUNS} groups=${GROUPS.join(',')} alts=${ALT_COUNT}`,
);
console.log(
  'groups  ansTok  altTok  nodes      medianMs  p90Ms   worstMs  exhaustCount',
);
console.log(
  `limits: anyOf<=${MAX_ALT_CHARS}ch · answer<=${MAX_ANSWER_CHARS}ch (~${MAX_ANSWER_TOKENS} tok)`,
);

for (const groups of GROUPS) {
  for (const answerTokens of ANSWER_TOKENS) {
    for (const altTokens of ALT_TOKENS) {
      if (altTokens > answerTokens) continue;

      const samples = [];
      let nodes = 0;
      let exhaustedCount = 0;

      for (let run = 0; run < RUNS; run += 1) {
        const result = measure(
          build({
            groups,
            answerTokens,
            altTokens,
            seed: groups * 100000 + answerTokens * 100 + altTokens * 10 + run,
          }),
        );
        samples.push(result.ms);
        nodes = Math.max(nodes, result.nodes);
        if (result.exhausted) exhaustedCount += 1;
      }

      const sorted = [...samples].sort((a, b) => a - b);
      const p90 =
        sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];

      console.log(
        [
          String(groups).padEnd(7),
          String(answerTokens).padEnd(7),
          String(altTokens).padEnd(7),
          String(nodes).padEnd(10),
          median(samples).toFixed(2).padEnd(9),
          p90.toFixed(2).padEnd(7),
          Math.max(...samples)
            .toFixed(2)
            .padEnd(8),
          `${exhaustedCount}/${RUNS}`,
        ].join('  '),
      );
    }
  }
}
