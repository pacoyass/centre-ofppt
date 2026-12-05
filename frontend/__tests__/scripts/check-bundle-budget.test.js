import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The bundle checker's target directory and its growth allowance.
 *
 * Two regressions live here.
 *
 * 1. `NEXT_DIST_DIR`. Before it, `DIST` was hard-coded to `.next`, so a production
 *    build could not be measured while it lived anywhere else — which blocked
 *    measuring an isolated build without overwriting the directory a running
 *    `next dev` owns. The default is asserted too: existing callers must not change.
 *
 * 2. The allowance. The baseline is now an evidence-based measurement of the current
 *    Next 16 + Sentry 11 build rather than the November 19 build, so these cases pin
 *    that the recorded baseline passes, that growth inside the existing `SLACK`
 *    still passes, and that growth beyond it still fails. Without them a future
 *    baseline edit could quietly widen the allowance and nothing would notice.
 *
 * The script is run as a child process rather than imported, because it executes its
 * own `main()` on load and calls `process.exit`.
 */
const ROOT = path.resolve(import.meta.dirname, "../..");
const SCRIPT = path.join(ROOT, "scripts", "check-bundle-budget.mjs");
const BUDGET = JSON.parse(
  readFileSync(path.join(ROOT, ".bundle-budget.json"), "utf8"),
);

/** Runs the checker and returns `{ status, output }` without throwing on failure. */
function runChecker(env = {}) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    return { status: 0, output: stdout };
  } catch (error) {
    return {
      status: error.status ?? 1,
      output: `${error.stdout ?? ""}${error.stderr ?? ""}`,
    };
  }
}

/** A synthetic build whose shared floor is far under the real budget. */
function writeFixtureBuild() {
  return writeSizedBuild(2048);
}

/**
 * A build whose single shared chunk holds `targetBytes` of incompressible data, so
 * the measured floor tracks the requested size. Random bytes are used deliberately:
 * compressible filler would let the checker's gzip measurement drift far from the
 * number this test is aiming at.
 */
function writeSizedBuild(targetBytes) {
  const dir = mkdtempSync(path.join(tmpdir(), "topos-budget-"));
  writeFileSync(path.join(dir, "BUILD_ID"), "fixture-build", "utf8");
  mkdirSync(path.join(dir, "static", "chunks"), { recursive: true });
  writeFileSync(
    path.join(dir, "static", "chunks", "fixture-shared.js"),
    randomBytes(targetBytes),
  );
  writeFileSync(
    path.join(dir, "build-manifest.json"),
    JSON.stringify({ rootMainFiles: ["static/chunks/fixture-shared.js"] }),
    "utf8",
  );
  return dir;
}

/** The floor the checker will measure for a fixture, computed the same way. */
function fixtureFloor(dir) {
  return gzipSync(
    readFileSync(path.join(dir, "static", "chunks", "fixture-shared.js")),
  ).length;
}

const fixtures = [];
function fixture(targetBytes) {
  const dir = writeSizedBuild(targetBytes);
  fixtures.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of fixtures) rmSync(dir, { recursive: true, force: true });
});

describe("the bundle checker can be pointed at an isolated build", () => {
  it("measures the directory named by NEXT_DIST_DIR", () => {
    const dir = writeFixtureBuild();
    fixtures.push(dir);

    const { status, output } = runChecker({ NEXT_DIST_DIR: dir });

    // A floor of a few kilobytes cannot breach the real budget, so a pass proves the
    // checker read the fixture rather than the project's own `.next`. The report
    // names the build id and the floor; it does not list chunk filenames, so the
    // fixture's own BUILD_ID is the identifier to assert on.
    expect(status).toBe(0);
    expect(output).toContain("fixture-build");
    expect(output).toContain("bundle budget OK");
  });

  it("names the overridden directory when it holds no build", () => {
    const missing = path.join(tmpdir(), `topos-absent-${Date.now()}`);
    const { status, output } = runChecker({ NEXT_DIST_DIR: missing });

    expect(status).toBe(2);
    expect(output).toContain(missing);
    expect(output).toMatch(/No production build found in/);
  });

  it("still defaults to .next when the variable is unset", () => {
    const env = { ...process.env };
    delete env.NEXT_DIST_DIR;
    let status = 0;
    let output = "";
    try {
      output = execFileSync(process.execPath, [SCRIPT], {
        cwd: ROOT,
        encoding: "utf8",
        env,
      });
    } catch (error) {
      status = error.status ?? 1;
      output = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }

    // Any of three outcomes is valid, and which one depends on the environment
    // rather than on the code under test: `.next` may hold a passing build (0), a
    // failing one (1), or no build at all (2). The third case is the CI case — the
    // frontend job runs `Run Tests` before `Build`, so `.next` does not exist yet —
    // and asserting only [0, 1] made this suite pass locally (where a dev build is
    // present) and fail in CI. The property actually worth pinning is that the
    // default resolves to `.next` and never to a temp fixture, so exit 2 is accepted
    // and then required to name `.next`.
    expect([0, 1, 2]).toContain(status);
    expect(output).not.toContain("topos-budget-");
    if (status === 2) {
      expect(output).toContain("No production build found in .next");
    } else {
      expect(output).toMatch(/shared floor \(rootMainFiles\)/);
    }
  });
});

describe("the recorded baseline and its growth allowance", () => {
  it("records a positive baseline with library thresholds", () => {
    // Guards the schema this suite depends on; a malformed baseline would otherwise
    // make every assertion below pass vacuously.
    expect(BUDGET.sharedGzip).toBeGreaterThan(0);
    expect(BUDGET.routeCount).toBeGreaterThan(0);
    expect(Object.keys(BUDGET.libraries).length).toBeGreaterThan(0);
  });

  it("passes at the recorded baseline", () => {
    const dir = fixture(BUDGET.sharedGzip - 4096);
    const floor = fixtureFloor(dir);

    expect(floor).toBeLessThanOrEqual(BUDGET.sharedGzip);
    expect(runChecker({ NEXT_DIST_DIR: dir }).status).toBe(0);
  });

  it("passes for growth that stays inside the existing allowance", () => {
    // Halfway between the baseline and the 1.1x ceiling.
    const target = Math.round(BUDGET.sharedGzip * 1.05);
    const dir = fixture(target);
    const floor = fixtureFloor(dir);

    expect(floor).toBeGreaterThan(BUDGET.sharedGzip);
    expect(floor).toBeLessThan(BUDGET.sharedGzip * 1.1);
    expect(runChecker({ NEXT_DIST_DIR: dir }).status).toBe(0);
  });

  it("fails once growth exceeds the existing allowance", () => {
    const target = Math.round(BUDGET.sharedGzip * 1.15);
    const dir = fixture(target);
    const floor = fixtureFloor(dir);

    expect(floor).toBeGreaterThan(BUDGET.sharedGzip * 1.1);
    const { status, output } = runChecker({ NEXT_DIST_DIR: dir });
    expect(status).toBe(1);
    expect(output).toContain("BUNDLE BUDGET FAILED");
    expect(output).toContain("shared floor grew to");
  });
});
