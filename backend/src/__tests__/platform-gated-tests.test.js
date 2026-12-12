import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * A rail against platform-gated tests that report themselves as *skipped*.
 *
 * ## Why this exists
 *
 * The `backend-redis` job runs the whole suite and then asserts **zero skips**
 * (`scripts/assert-redis-tests-ran.mjs`). That gate is deliberate — in Redis mode a skipped
 * suite is a suite nobody noticed was not running — and it is right.
 *
 * It broke on 2026-12-10. The Packet Tracer work added two host-platform checks:
 *
 * - `uia-findfirst.test.js` — `describe.skipIf(!isWindows)` around the whole file
 * - `adapter-dispatch.test.js` — one `it.skipIf(process.platform !== 'win32')`
 *
 * On `ubuntu-latest` both conditions are true, so those tests were **collected and skipped**:
 * eleven of them. The suite passed with `2865 passed | 11 skipped`, the test step went green,
 * and the gate failed on the skip count — a red job whose tests had all passed, and a message
 * pointing at the Redis service, which was running perfectly.
 *
 * ## The distinction that was missing
 *
 * There are two ways to gate a test on a condition, and **both** leave it in the report:
 *
 * - `skipIf(condition)` — collects the test and marks it skipped when the condition holds.
 * - `runIf(condition)` — marked in the docs as "run only if", but implemented in Vitest as
 *   `skipIf(!condition)`, so it behaves identically. Measured, not assumed: on vitest 4.1.8 a
 *   probe file holding `describe.runIf(false)(…)` and `it.runIf(false)(…)` reported
 *   `numPendingTests = 4`, each assertion at `status: "skipped"`.
 *
 * A third way leaves nothing behind: **do not call `describe`/`it` at all**. Also measured — a
 * conditional `describe` whose condition was false gave `numTotalTests = 3,
 * numPendingTests = 0`. That is why this rail bans `skipIf`/`runIf`/`todo` rather than merely
 * pointing at `runIf`, which would have been a no-op fix.
 *
 * A test that cannot run on this host is not pending — it is *inapplicable*. Leaving it in the
 * report is what made a legitimate platform difference indistinguishable from a suite that
 * silently stopped running, and no reader of the job summary could tell which they had.
 *
 * ## What this file does NOT say
 *
 * That platform-gated tests are unwelcome, or that the gate should be relaxed. Windows-only
 * coverage is real coverage and it still runs on Windows. The rail is narrow on purpose: it
 * fires only on a file that mentions `process.platform` **and** gates a test with one of those
 * helpers. A `describe.skipIf(!dbUp)` suite is untouched — that guard is about a resource this
 * host may or may not reach, which is a different question from which operating system is
 * running, and the `backend-redis` job is arranged so it is always reachable there.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..');

/** Every test file under `src/`, addressed relative to it. */
function testFiles(dir = SRC) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) return testFiles(full);
    return /\.test\.jsx?$/.test(entry.name)
      ? [path.relative(SRC, full).split(path.sep).join('/')]
      : [];
  });
}

/** The file's source with comment lines removed, so prose cannot trigger the rail. */
function code(file) {
  return fs
    .readFileSync(path.join(SRC, file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');
}

describe('a test that cannot run on this host is not reported as skipped', () => {
  const offenders = testFiles()
    .map((file) => ({ file, source: code(file) }))
    .filter(
      ({ source }) =>
        /process\.platform/.test(source) &&
        /(describe|it|test)\.(skip|skipIf|runIf|todo)\s*\(/.test(source),
    )
    .map(({ file }) => file);

  it('gates no test on the host platform with skipIf, runIf or todo', () => {
    /*
     * Register the test only on the host that can run it, and register nothing elsewhere:
     *
     *   describe.skipIf(!isWindows)(…)      // ← counted as skipped off Windows
     *   describe.runIf(isWindows)(…)        // ← identical, it is skipIf(!condition)
     *   if (isWindows) describe(…);         // ← correct: absent from the report
     *
     * A named helper reads better where the block is long:
     *
     *   const describeOnWindows = isWindows ? describe : () => {};
     *   describeOnWindows('…', () => { … });
     *
     * If a genuinely pending platform test is ever wanted, say so in this file's header and
     * scope the exception here rather than relaxing the CI gate.
     */
    expect(
      offenders,
      `These files gate a test on the host platform with skipIf/runIf/todo, so the test is ` +
        `counted as skipped on every other platform and the backend-redis zero-skip gate fails ` +
        `with the tests themselves passing:\n  ${offenders.join('\n  ')}\n` +
        `Register the test conditionally instead — see this file's header.`,
    ).toEqual([]);
  });

  it('found test files to scan, so the rail cannot pass vacuously', () => {
    // A guard on the guard: a wrong SRC path would make `offenders` empty and the assertion
    // above would pass while checking nothing.
    const files = testFiles();

    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain('__tests__/docker-entrypoint.test.js');
  });

  it('every Windows-only suite the config excludes still exists', () => {
    /*
     * The other half of the arrangement. `vitest.config.js` cannot collect a Windows-only file
     * off Windows, so a comment inside that file is the only thing stopping a platform guard
     * from coming back — and an exclusion entry that points at a file somebody renamed is dead
     * weight that reads as protection.
     *
     * Parsed as text, like the rest of this repository's rails: there is no YAML or JS config
     * parser in the dependency tree, and adding one to check a list of two paths is not a trade
     * worth making. The list is read from the config rather than duplicated here, so the two
     * cannot drift.
     */
    const config = fs.readFileSync(
      path.join(SRC, '..', 'vitest.config.js'),
      'utf8',
    );
    const block = /const WINDOWS_ONLY_SUITES = \[([\s\S]*?)\];/.exec(config);

    expect(
      block,
      'WINDOWS_ONLY_SUITES is missing from vitest.config.js',
    ).not.toBeNull();

    const listed = [...block[1].matchAll(/'([^']+)'/g)].map(
      (match) => match[1],
    );

    expect(listed.length).toBeGreaterThan(0);

    for (const file of listed) {
      expect(fs.existsSync(path.join(SRC, '..', file)), file).toBe(true);
    }
  });
});
