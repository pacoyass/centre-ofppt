#!/usr/bin/env node
/**
 * Bundle ratchet for the TOPOS frontend.
 *
 * Guards the two regressions that actually cost users time:
 *
 *   1. A heavy library (gsap/lenis, framer-motion) leaking back into the shared
 *      graph. When it lives in `app/layout.js`, every route downloads it, and
 *      every future route inherits the tax. This is the regression that
 *      `SmoothScroll` caused on 46 of 47 routes before the landing-only move.
 *   2. The shared framework floor (`rootMainFiles`) growing silently.
 *
 * Chunk filenames are content hashes and change on every build, so libraries are
 * located by looking *inside* the files, never by filename.
 *
 * Requires a production build: run `npm run build` first.
 *
 *   node scripts/check-bundle-budget.mjs            verify against the baseline
 *   node scripts/check-bundle-budget.mjs --update   rewrite the baseline
 *
 * This is a ratchet, not a performance score: route counts come from the
 * per-route client-reference manifests and over-count lazily loaded chunks. Use
 * it to catch direction, and Lighthouse for absolute numbers.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/**
 * Which build to measure.
 *
 * Defaults to `.next`, so every existing caller behaves exactly as before. The
 * override exists because a production build must sometimes go to an isolated
 * directory (a second build for comparison, or measuring while a dev server owns
 * `.next`), and the checker hard-coding one path made that impossible to verify.
 * It is read from `NEXT_DIST_DIR` — the same variable `next.config.mjs` uses for
 * `distDir` — so the build and the measurement agree by construction.
 */
const DIST_DIR = process.env.NEXT_DIST_DIR || ".next";
// `resolve`, not `join`: a relative value is taken from the project root, and an
// absolute one is honoured as given, so a test can point it at a temp fixture.
const DIST = resolve(ROOT, DIST_DIR);
const BUDGET_PATH = join(ROOT, ".bundle-budget.json");

/** Growth tolerated for byte budgets before the check fails. */
const SLACK = 1.1;

/**
 * Heavy libraries that must not become part of the shared graph.
 * Each entry is a set of strings that must all appear in the same chunk.
 */
const LIBRARIES = {
  "gsap+lenis": ["ScrollTrigger", "lenis"],
  "framer-motion": ["whileInView", "dragConstraints"],
};

function walk(dir, matches) {
  const found = [];
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, matches));
    else if (matches(entry.name)) found.push(full);
  }
  return found;
}

function gzipSize(file) {
  return gzipSync(readFileSync(file)).length;
}

function measure() {
  const buildId = readFileSync(join(DIST, "BUILD_ID"), "utf8").trim();
  const chunks = walk(join(DIST, "static"), (name) => name.endsWith(".js"));

  const libraries = {};
  for (const [name, markers] of Object.entries(LIBRARIES)) {
    const chunk = chunks.find((file) => {
      const text = readFileSync(file, "utf8");
      return markers.every((marker) => text.includes(marker));
    });
    libraries[name] = chunk
      ? {
          file: relative(DIST, chunk).split(sep).join("/"),
          filename: chunk.split(sep).pop(),
          gzip: gzipSize(chunk),
          routes: 0,
        }
      : { file: null, filename: null, gzip: 0, routes: 0 };
  }

  const appDir = join(DIST, "server", "app");
  const routes = walk(
    appDir,
    (name) => name === "page_client-reference-manifest.js",
  ).map((file) => {
    const rel = relative(appDir, dirname(file)).split(sep).join("/");
    return { route: rel ? `/${rel}` : "/", text: readFileSync(file, "utf8") };
  });

  for (const entry of Object.values(libraries)) {
    if (!entry.filename) continue;
    entry.routes = routes.filter((r) => r.text.includes(entry.filename)).length;
  }

  const manifest = JSON.parse(
    readFileSync(join(DIST, "build-manifest.json"), "utf8"),
  );
  const sharedGzip = manifest.rootMainFiles.reduce((total, file) => {
    const path = join(DIST, file.split("/").join(sep));
    return existsSync(path) ? total + gzipSize(path) : total;
  }, 0);

  return { buildId, routeCount: routes.length, sharedGzip, libraries };
}

function report(current) {
  const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
  console.log(`build ${current.buildId} — ${current.routeCount} routes`);
  console.log(`shared floor (rootMainFiles): ${kb(current.sharedGzip)} gzip`);
  for (const [name, entry] of Object.entries(current.libraries)) {
    const where =
      entry.routes === 0
        ? "not bundled"
        : `${entry.routes}/${current.routeCount} routes`;
    console.log(
      `  ${name.padEnd(15)} ${kb(entry.gzip).padStart(9)} gzip · ${where}`,
    );
  }
}

function main() {
  if (!existsSync(join(DIST, "BUILD_ID"))) {
    console.error(
      `No production build found in ${DIST_DIR} — run \`npm run build\`.`,
    );
    process.exit(2);
  }

  const current = measure();
  const update = process.argv.includes("--update");

  if (update) {
    writeFileSync(BUDGET_PATH, `${JSON.stringify(current, null, 2)}\n`);
    report(current);
    console.log("\nbaseline written to .bundle-budget.json");
    return;
  }

  if (!existsSync(BUDGET_PATH)) {
    console.error(
      "No .bundle-budget.json — create it with `npm run bundle:baseline`.",
    );
    process.exit(2);
  }

  const budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8"));
  const failures = [];

  if (current.sharedGzip > budget.sharedGzip * SLACK) {
    failures.push(
      `shared floor grew to ${current.sharedGzip} B gzip (budget ${budget.sharedGzip} B)`,
    );
  }

  for (const [name, entry] of Object.entries(current.libraries)) {
    const base = budget.libraries?.[name];
    if (!base) continue;
    if (entry.routes > base.routes) {
      failures.push(
        `${name} now loads on ${entry.routes} routes (budget ${base.routes}) — it belongs outside the shared layout`,
      );
    }
    if (entry.gzip > base.gzip * SLACK) {
      failures.push(
        `${name} chunk grew to ${entry.gzip} B gzip (budget ${base.gzip} B)`,
      );
    }
  }

  report(current);

  if (failures.length > 0) {
    console.error("\nBUNDLE BUDGET FAILED");
    for (const failure of failures) console.error(`  × ${failure}`);
    process.exit(1);
  }

  console.log("\nbundle budget OK");
}

main();
