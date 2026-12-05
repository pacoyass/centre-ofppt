import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Adversarial measurement at **10 groups × 20 alternatives**, the configuration
 * the owner asked to compare before deciding whether to lower `GROUPS_MAX` or to
 * forbid `allowExtraTokens = false` above some group count.
 *
 * Everything here runs at the production budget (`COVER_STATE_LIMIT`). Each shape
 * is built to be *adversarial*: many overlapping alternatives of several lengths
 * so the bound has real work to do, rather than decoys that never match.
 *
 * Run from `backend/`: `node scripts/bench-cover-adv10.mjs [--explore]`
 */

const RUNS = 7;
const GROUPS = 10;
const ALT_COUNT = 20;
const EXPLORE_BUDGET = 50000000;
const explore = process.argv.includes('--explore');

function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * A dense adversarial shape: the answer is a block of distinct tokens, and every
 * alternative is a short run drawn from it, so placements overlap heavily and the
 * bound must actually prune.
 */
function build({ answerTokens, altTokens, seed }) {
  const random = makeRandom(seed);
  const tokens = Array.from({ length: answerTokens }, (_, i) => `t${i}`);
  const groups = [];

  for (let g = 0; g < GROUPS; g += 1) {
    const anyOf = [];

    for (let a = 0; a < ALT_COUNT; a += 1) {
      const length = Math.max(1, altTokens);
      const span = Math.max(1, answerTokens - length + 1);
      const start = Math.floor(random() * span);
      anyOf.push(tokens.slice(start, start + length).join(' '));
    }

    groups.push({ id: `g${g}`, points: 1, anyOf });
  }

  return { tokens, groups };
}

function measure(shape, stateLimit) {
  const options = { tokens: shape.tokens, groups: shape.groups };
  if (stateLimit !== undefined) options.stateLimit = stateLimit;

  const started = process.hrtime.bigint();
  const result = findBestCover(options);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;

  return {
    nodes: result.states,
    ms,
    exhausted: result.exhausted,
    found: result.cover !== null,
    points: result.points.toString(),
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function sweep(stateLimit, label) {
  console.log(`\n### ${label}`);
  console.log(
    'ansTok  altTok  nodes      medianMs  worstMs  exhaust  found  points',
  );

  for (const answerTokens of [20, 40, 60, 80, 120]) {
    for (const altTokens of [1, 2, 3, 5]) {
      if (altTokens > answerTokens) continue;

      const samples = [];
      let last = null;

      for (let run = 0; run < RUNS; run += 1) {
        last = measure(
          build({
            answerTokens,
            altTokens,
            seed: answerTokens * 100 + altTokens + run,
          }),
          stateLimit,
        );
        samples.push(last.ms);
      }

      console.log(
        [
          String(answerTokens).padEnd(7),
          String(altTokens).padEnd(7),
          String(last.nodes).padEnd(10),
          median(samples).toFixed(2).padEnd(9),
          Math.max(...samples)
            .toFixed(2)
            .padEnd(8),
          String(last.exhausted).padEnd(8),
          String(last.found).padEnd(6),
          last.points,
        ].join('  '),
      );
    }
  }
}

console.log(
  `groups=${GROUPS} alternatives=${ALT_COUNT} runs=${RUNS} production budget=${COVER_STATE_LIMIT}`,
);
sweep(undefined, 'PRODUCTION budget (500 000)');

if (explore) {
  console.log(
    `\n### EXPLORATORY — budget ${EXPLORE_BUDGET}, NOT a production result`,
  );
  sweep(EXPLORE_BUDGET, `EXPLORATORY budget (${EXPLORE_BUDGET})`);
}
