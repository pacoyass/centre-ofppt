import fs from 'node:fs';

// Fails CI unless the Redis-mode vitest report proves that:
// 1. every test ran (zero skips — with a live Redis nothing may skip), and
// 2. a healthy number of Redis-dependent tests actually passed.
// Without this guard, Redis-mode suites skip silently when their probe
// (127.0.0.1:6399) finds no server and CI would stay green while covering
// only the memory-mode code paths.

const file = process.argv[2] ?? 'reports/vitest.json';

if (!fs.existsSync(file)) {
  console.error(`[assert-redis-tests-ran] FAILED: report not found: ${file}`);
  process.exit(1);
}

let report;
try {
  report = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`[assert-redis-tests-ran] FAILED: unreadable report: ${err.message}`);
  process.exit(1);
}

const assertionResults = (report.testResults ?? []).flatMap(
  (tr) => tr.assertionResults ?? [],
);

const total =
  assertionResults.length > 0
    ? assertionResults.length
    : (report.numTotalTests ?? 0);
const skipped =
  assertionResults.length > 0
    ? assertionResults.filter(
        (r) => r.status === 'skipped' || r.status === 'todo',
      ).length
    : (report.numPendingTests ?? 0);
const redisPassed = assertionResults.filter(
  (r) => r.status === 'passed' && /redis/i.test(r.fullName ?? ''),
).length;

const errors = [];
if (total === 0) {
  errors.push('no tests found in report — the test run did not produce results');
}
if (skipped > 0) {
  errors.push(
    `${skipped} test(s) were skipped — Redis-mode CI must run the FULL suite with zero skips (is the Redis service reachable on 127.0.0.1:6399?)`,
  );
}
if (redisPassed < 10) {
  errors.push(
    `only ${redisPassed} passing test(s) reference Redis (expected >= 10) — the Redis-dependent suites (mfa-challenge-store, redis-recovery, redis-recovery-app) did not execute`,
  );
}

if (errors.length > 0) {
  console.error(
    `[assert-redis-tests-ran] FAILED:\n - ${errors.join('\n - ')}`,
  );
  process.exit(1);
}

console.log(
  `[assert-redis-tests-ran] OK: ${total} tests ran, 0 skipped, ${redisPassed} Redis-dependent tests passed.`,
);
