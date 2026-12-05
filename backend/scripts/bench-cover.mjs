import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Benchmark for the cover search on the dense worst case at the documented
 * configurable maximum: 20 groups x 20 alternatives over a 60-token answer.
 *
 * Runs at the **production** budget (`COVER_STATE_LIMIT`) by default. A higher
 * probe is only taken when `--explore` is passed, and it is labelled as
 * exploratory so its numbers can never be mistaken for production behaviour.
 *
 * Run from `backend/`:
 *   node scripts/bench-cover.mjs [runs]
 *   node scripts/bench-cover.mjs [runs] --explore
 */

const G = 20;
const A = 20;
const L = 3;
const words = Array.from({ length: G * L }, (_, i) => `t${i}`);

const groups = Array.from({ length: G }, (_, g) => ({
  id: `g${g}`,
  points: 1,
  anyOf: [
    words.slice(g * L, g * L + L).join(' '),
    ...Array.from({ length: A - 1 }, (_, a) => words[(g + a) % words.length]),
  ],
}));

const args = process.argv.slice(2);
const explore = args.includes('--explore');
const runs = Number(args.find((arg) => /^\d+$/.test(arg)) ?? 5);

if (explore) {
  console.log(
    `EXPLORATORY — budget raised to 50000000. NOT the production limit (${COVER_STATE_LIMIT}).`,
  );
}

const samples = [];
let states = 0;
let exhausted = false;

for (let index = 0; index < runs; index += 1) {
  const started = process.hrtime.bigint();
  const result = explore
    ? findBestCover({ tokens: words, groups, stateLimit: 50000000 })
    : findBestCover({ tokens: words, groups });
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;

  states = result.states;
  exhausted = result.exhausted;
  samples.push(elapsed);
}

const sorted = [...samples].sort((a, b) => a - b);
const median = sorted[Math.floor(sorted.length / 2)];

console.log(
  `budget=${explore ? 50000000 : COVER_STATE_LIMIT} runs=${runs} nodes=${states} exhausted=${exhausted} min=${sorted[0].toFixed(1)}ms median=${median.toFixed(1)}ms max=${sorted.at(-1).toFixed(1)}ms`,
);
