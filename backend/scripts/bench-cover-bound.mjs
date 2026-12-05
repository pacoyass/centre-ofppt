import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Measures the cover search across answer sizes at the documented configurable
 * maximum of 20 groups x 20 alternatives — the densest config a teacher can
 * author.
 *
 * Every row runs at the **production** budget (`COVER_STATE_LIMIT`) and reports
 * whether the search reached `COVER_SEARCH_EXHAUSTED`. Passing `--explore` adds a
 * second, clearly-labelled column measured with a much higher budget, so the true
 * shape of the cost is visible without pretending that budget is production.
 *
 * Run from `backend/`:
 *   node scripts/bench-cover-bound.mjs
 *   node scripts/bench-cover-bound.mjs --explore
 */

const G = 20;
const A = 20;
const EXPLORE_BUDGET = 50000000;
const explore = process.argv.includes('--explore');

function build(tokens) {
  return Array.from({ length: G }, (_, g) => ({
    id: `g${g}`,
    points: 1,
    anyOf: Array.from({ length: A }, (_, a) => {
      // A mix of 1- and 3-token alternatives, so the search faces real choices
      // rather than a single forced partition.
      if (a % 5 === 0) {
        const start = (g * 3 + a) % Math.max(1, tokens.length - 2);
        return tokens.slice(start, start + 3).join(' ');
      }
      return tokens[(g + a) % tokens.length];
    }),
  }));
}

function measure(tokens, groups, stateLimit) {
  const started = process.hrtime.bigint();
  const result = findBestCover({ tokens, groups, stateLimit });
  const elapsed = Number(process.hrtime.bigint() - started) / 1e6;

  return {
    nodes: result.states,
    ms: elapsed,
    exhausted: result.exhausted,
  };
}

const header = explore
  ? 'tokens  chars~  | prod nodes  prod ms  exhausted  | explore nodes  explore ms'
  : 'tokens  chars~  nodes       ms       exhausted';

console.log(
  `production budget = ${COVER_STATE_LIMIT}; exploratory budget = ${explore ? EXPLORE_BUDGET : 'not measured'}`,
);
console.log(header);

for (const size of [20, 40, 60, 80, 120, 240, 480]) {
  const tokens = Array.from({ length: size }, (_, i) => `t${i}`);
  const groups = build(tokens);

  const prod = measure(tokens, groups, COVER_STATE_LIMIT);
  const cells = [String(size).padEnd(7), String(size * 6).padEnd(7)];

  if (explore) {
    const wide = measure(tokens, groups, EXPLORE_BUDGET);
    cells.push(
      String(prod.nodes).padEnd(10),
      prod.ms.toFixed(1).padEnd(7),
      String(prod.exhausted).padEnd(10),
      String(wide.nodes).padEnd(13),
      wide.ms.toFixed(1),
    );
  } else {
    cells.push(
      String(prod.nodes).padEnd(11),
      prod.ms.toFixed(1).padEnd(8),
      String(prod.exhausted),
    );
  }

  console.log(cells.join('  '));
}
