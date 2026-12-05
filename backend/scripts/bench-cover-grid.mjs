import {
  COVER_STATE_LIMIT,
  findBestCover,
} from '../src/modules/academics/domain/grading.js';

/**
 * Compares candidate input limits for `TOKEN_GROUPS` against the **production**
 * cover budget.
 *
 * Every row runs with `COVER_STATE_LIMIT` (500 000). `--explore` adds a second,
 * separately-labelled section at a raised budget; those numbers are never mixed
 * into the production table.
 *
 * ## Why the corpus is built rather than random
 *
 * Random alternatives almost never partition an answer, and a search that finds
 * no cover exits after one node. A random corpus therefore measures the
 * "no cover" path and nothing else. Each coverable shape here instead splits the
 * answer into `groups` contiguous runs, makes each group's first alternative its
 * own run, and fills the rest with decoy spans drawn from the answer. That forces
 * the search to work for its bound, which is the cost under test.
 *
 * ## Two distinct questions
 *
 * 1. **Does the answer length matter?** Swept over 20–120 tokens with
 *    alternatives that fit.
 * 2. **Does a long alternative cost anything?** A separate section authors
 *    alternatives *longer than the answer*. They can never match, so the honest
 *    expectation is "costs nothing, no cover" — which is itself the answer to
 *    whether alternative length needs a cap.
 *
 * `QUESTION_ACCEPTED_MAX` (2000) bounds `AcceptedAnswer.value` only. It is not a
 * bound on a student answer or on `anyOf`, so it is never reused here.
 *
 * Run from `backend/`:
 *   node scripts/bench-cover-grid.mjs
 *   node scripts/bench-cover-grid.mjs --explore
 */

const RUNS = 5;
const ALT_COUNT = 20;
const CHARS_PER_TOKEN = 6;
const EXPLORE_BUDGET = 50000000;

const GROUPS = [10, 20];
const ALT_CHARS = [200, 500, 2000];
const ANSWER_TOKENS = [20, 40, 60, 80, 120];

/** Deterministic PRNG so every run measures the same corpus. */
function makeRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/** Splits `answerTokens` into `groups` contiguous runs, as evenly as possible. */
function partition(answerTokens, groups) {
  if (groups > answerTokens) return null;

  const base = Math.floor(answerTokens / groups);
  const extra = answerTokens % groups;
  const runs = [];
  let position = 0;

  for (let index = 0; index < groups; index += 1) {
    const length = base + (index < extra ? 1 : 0);
    runs.push({ start: position, length });
    position += length;
  }

  return runs;
}

/**
 * A coverable shape: every alternative fits inside the answer, so a cover exists
 * and the decoys create real branching.
 */
function buildCoverable({ groups, altTokens, answerTokens }) {
  const random = makeRandom(groups * 100000 + altTokens * 1000 + answerTokens);
  const tokens = Array.from({ length: answerTokens }, (_, i) => `t${i}`);
  const runs = partition(answerTokens, groups);
  const built = [];

  for (let g = 0; g < groups; g += 1) {
    const own = runs[g];
    const ownLength = Math.min(altTokens, own.length);
    const anyOf = [tokens.slice(own.start, own.start + ownLength).join(' ')];

    while (anyOf.length < ALT_COUNT) {
      const span = answerTokens - altTokens + 1;
      const start = Math.floor(random() * span);
      anyOf.push(tokens.slice(start, start + altTokens).join(' '));
    }

    built.push({ id: `g${g}`, points: 1, anyOf });
  }

  return {
    tokens,
    groups: built,
    coverPossible: true,
    altTokensUsed: altTokens,
  };
}

/**
 * An uncoverable shape: every alternative is longer than the answer, so nothing
 * can match. Measures the cost of authoring long alternatives.
 */
function buildOversize({ groups, altTokens, answerTokens }) {
  const tokens = Array.from({ length: answerTokens }, (_, i) => `t${i}`);
  const built = [];

  for (let g = 0; g < groups; g += 1) {
    const anyOf = Array.from({ length: ALT_COUNT }, (_, a) =>
      Array.from({ length: altTokens }, (_, i) => `x${g}_${a}_${i}`).join(' '),
    );

    built.push({ id: `g${g}`, points: 1, anyOf });
  }

  return {
    tokens,
    groups: built,
    coverPossible: false,
    altTokensUsed: altTokens,
  };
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
    points: result.points.toString(),
    found: result.cover !== null,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function sample(shape, stateLimit) {
  const samples = [];
  let last = null;

  for (let run = 0; run < RUNS; run += 1) {
    last = measure(shape, stateLimit);
    samples.push(last.ms);
  }

  return {
    nodes: last.nodes,
    medianMs: median(samples),
    worstMs: Math.max(...samples),
    exhausted: last.exhausted,
    points: last.points,
    found: last.found,
  };
}

function runGrid(stateLimit) {
  const rows = [];

  for (const groups of GROUPS) {
    for (const altChars of ALT_CHARS) {
      const requested = Math.round(altChars / CHARS_PER_TOKEN);

      for (const answerTokens of ANSWER_TOKENS) {
        const fits = requested <= answerTokens;
        const altTokens = fits ? requested : answerTokens;
        const shape = fits
          ? buildCoverable({ groups, altTokens, answerTokens })
          : buildOversize({ groups, altTokens: requested, answerTokens });

        rows.push({
          groups,
          altChars,
          requested,
          altTokensUsed: shape.altTokensUsed,
          answerTokens,
          coverPossible: shape.coverPossible,
          ...sample(shape, stateLimit),
        });
      }
    }
  }

  return rows;
}

function printTable(rows, label) {
  console.log(`\n### ${label}`);
  console.log(
    'groups  altChars  reqTok  used  ansTok  coverOK  nodes    medianMs  worstMs  exhaust  found  points',
  );

  for (const row of rows) {
    console.log(
      [
        String(row.groups).padEnd(7),
        String(row.altChars).padEnd(9),
        String(row.requested).padEnd(7),
        String(row.altTokensUsed).padEnd(5),
        String(row.answerTokens).padEnd(7),
        String(row.coverPossible).padEnd(8),
        String(row.nodes).padEnd(8),
        row.medianMs.toFixed(2).padEnd(9),
        row.worstMs.toFixed(2).padEnd(8),
        String(row.exhausted).padEnd(8),
        String(row.found).padEnd(6),
        row.points,
      ].join('  '),
    );
  }
}

function summarise(rows, label) {
  const coverable = rows.filter((row) => row.coverPossible);
  const exhausting = rows.filter((row) => row.exhausted);
  const worst = rows.reduce((a, b) => (b.worstMs > a.worstMs ? b : a));
  const worstCoverable = coverable.reduce((a, b) =>
    b.worstMs > a.worstMs ? b : a,
  );

  console.log(`\n### Attempt cost, 200 questions — ${label}`);
  console.log(
    `  worst row overall     : ${worst.worstMs.toFixed(1)} ms  (groups=${worst.groups}, altChars=${worst.altChars}, ansTok=${worst.answerTokens})`,
  );
  console.log(
    `  worst coverable row   : ${worstCoverable.worstMs.toFixed(1)} ms  (groups=${worstCoverable.groups}, altChars=${worstCoverable.altChars}, ansTok=${worstCoverable.answerTokens})`,
  );
  console.log(
    `  200 x worst coverable : ${((worstCoverable.worstMs * 200) / 1000).toFixed(2)} s`,
  );
  console.log(
    `  200 x worst overall   : ${((worst.worstMs * 200) / 1000).toFixed(2)} s`,
  );
  console.log(
    `  rows that exhaust     : ${exhausting.length} / ${rows.length}`,
  );
  console.log(
    `  rows with no cover    : ${rows.filter((row) => !row.found).length} / ${rows.length}`,
  );

  if (exhausting.length > 0) {
    console.log(
      '  -> those shapes abort with COVER_SEARCH_EXHAUSTED; the attempt cannot be graded and must not be stored as 0.',
    );
  }
}

console.log(`production budget: COVER_STATE_LIMIT = ${COVER_STATE_LIMIT}`);
console.log(
  `runs per shape: ${RUNS} · alternatives per group: ${ALT_COUNT} · ~${CHARS_PER_TOKEN} chars/token`,
);

const production = runGrid(undefined);
printTable(production, 'PRODUCTION budget (500 000)');
summarise(production, 'PRODUCTION');

if (process.argv.includes('--explore')) {
  console.log(
    `\n### EXPLORATORY — budget raised to ${EXPLORE_BUDGET}, NOT a production result`,
  );
  const explored = runGrid(EXPLORE_BUDGET);
  printTable(explored, `EXPLORATORY budget (${EXPLORE_BUDGET})`);
  summarise(explored, 'EXPLORATORY');
}
