/**
 * Sanitize a Vitest JSON report into a short, publishable failure summary.
 *
 * The `backend-redis` job records `reports/vitest-redis.json`, but a raw Vitest
 * report can carry connection strings, tokens and user data inside assertion
 * messages and stack traces — and CI artifacts of a public repository are
 * world-readable. This extracts only what a diagnosis needs (counts, and per
 * failure the file, test name and message) with every secret-shaped run redacted,
 * so the summary can be uploaded with a short retention.
 *
 * Usage: node scripts/sanitize-vitest-report.mjs <in.json> <out.txt>
 */
import fs from 'node:fs';
import path from 'node:path';

const inPath = process.argv[2] ?? 'reports/vitest-redis.json';
const outPath = process.argv[3] ?? 'reports/vitest-redis.summary.txt';

/** Redact credentials, connection URLs, tokens and long opaque values. */
export function redact(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]*:[^\s/@]*@/gi, '$1<redacted>@')
    .replace(/([?&](?:password|pass|token|secret|key)=)[^\s&]+/gi, '$1<redacted>')
    .replace(
      /((?:authorization|bearer|token|secret|password|passwd|api[_-]?key)\s*[:=]\s*)\S+/gi,
      '$1<redacted>',
    )
    .replace(/v4\.[A-Za-z0-9._-]{20,}/g, '<redacted-paseto>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<redacted-long-value>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<redacted-email>');
}

function main() {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(inPath, 'utf8'));
  } catch (err) {
    const note = [
      `vitest report was not readable at ${inPath}: ${err.message}`,
      '(the job may have failed before writing it)',
      '',
    ].join('\n');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, note, 'utf8');
    console.log(`wrote ${outPath} (report missing; ${note.length} bytes)`);
    return;
  }

  const results = report.testResults ?? [];
  const assertions = results.flatMap((tr) => tr.assertionResults ?? []);
  const failed = assertions.filter((a) => a.status === 'failed');
  const skipped = assertions.filter(
    (a) => a.status === 'skipped' || a.status === 'todo',
  );

  const lines = [
    `total=${report.numTotalTests ?? assertions.length} passed=${report.numPassedTests ?? '-'} failed=${report.numFailedTests ?? failed.length} skipped=${report.numPendingTests ?? skipped.length}`,
    `files=${results.length}`,
    '',
  ];

  if (failed.length === 0) {
    lines.push('no failing assertions in the report');
  } else {
    for (const a of failed) {
      const file = a.ancestorTitles?.length
        ? `${a.ancestorTitles.join(' > ')} > ${a.title}`
        : (a.title ?? '<unnamed>');
      lines.push(`FAIL: ${redact(a.fullName ?? file)}`);
      for (const msg of a.failureMessages ?? []) {
        lines.push(`   ${redact(msg).replace(/\s*\n\s*/g, ' | ').slice(0, 700)}`);
      }
      lines.push('');
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');
  console.log(`wrote ${outPath} (${fs.statSync(outPath).size} bytes, redacted)`);
}

main();