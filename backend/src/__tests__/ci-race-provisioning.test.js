import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * The CI workflow's race-integration provisioning, validated as text.
 *
 * ## Why this is a test and not a review comment
 *
 * The two race/lock integration suites only run when a database matching
 * `^topos_race_[0-9a-f]{8}$` is configured and `TOPOS_RACE_DB_REQUIRED=1` is set. Every one of
 * those facts lives in `.github/workflows/ci.yml`, which nothing type-checks: a job renamed,
 * a `DATABASE_URL` retargeted, or a flag dropped would leave the suites silently skipped and
 * the violation invisible until someone read the file.
 *
 * So the workflow is asserted here. It is read as **plain text** — deliberately, because the
 * repository has no YAML parser (`node_modules/js-yaml` and `node_modules/yaml` are both
 * absent) and adding a dependency to check a file nobody edits often is not a trade worth
 * making. The parser below is therefore small and explicit about the shape it expects.
 *
 * ## What it deliberately does not prove
 *
 * That GitHub Actions runs the job successfully. That needs a real workflow run, which has
 * never happened from this checkout. These are structural assertions only.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW = path.join(
  HERE,
  '..',
  '..',
  '..',
  '.github',
  'workflows',
  'ci.yml',
);
const ASSERTION_SCRIPT = path.join(
  HERE,
  '..',
  '..',
  'scripts',
  'assert-redis-tests-ran.mjs',
);

const lines = fs.readFileSync(WORKFLOW, 'utf8').split(/\r?\n/);

/** The race database's name, in the shape the gate accepts. */
const RACE_DB_PATTERN = /^topos_race_[0-9a-f]{8}$/;

/**
 * The line ranges of every job, keyed by job name.
 *
 * Scanning starts **after** `jobs:`, because the workflow's `on:` block also holds
 * two-space-indented keys (`push:`, `pull_request:`) that would otherwise match the job
 * pattern. Within `jobs:`, a job is a line of exactly two spaces followed by a name and a
 * colon; its body runs to the next such line or the end of the file.
 */
function readJobs() {
  const jobsAt = lines.indexOf('jobs:');
  if (jobsAt === -1) throw new Error('ci.yml has no jobs: block');

  const jobs = new Map();
  let current = null;

  for (let index = jobsAt + 1; index < lines.length; index += 1) {
    const match = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(lines[index]);

    if (match) {
      current = match[1];
      jobs.set(current, []);
      continue;
    }

    if (current) jobs.get(current).push(lines[index]);
  }

  return jobs;
}

const jobs = readJobs();

/** Every job whose body matches `predicate`. */
const jobsMatching = (predicate) =>
  [...jobs]
    .filter(([, body]) => predicate(body.join('\n')))
    .map(([name]) => name);

/** The `POSTGRES_DB:` value a job's service declares, or `null`. */
const postgresDb = (body) => {
  const match = /^\s*POSTGRES_DB:\s*(\S+)\s*$/m.exec(body);
  return match ? match[1] : null;
};

/** Every `DATABASE_URL:` value in a job. */
const databaseUrls = (body) =>
  [...body.matchAll(/DATABASE_URL:\s*(\S+)/g)].map((match) => match[1]);

/** The database a connection string names, or `null`. */
function nameIn(url) {
  try {
    return new URL(url).pathname.replace(/^\//, '') || null;
  } catch {
    return null;
  }
}

/**
 * A scalar's value from a declared job body, with surrounding quotes removed, or `null`.
 *
 * Needed for `POSTGRES_PASSWORD`, where a regex over the raw text is not enough: `''` is a
 * non-empty match for `\S+`, so `/POSTGRES_PASSWORD:\s*\S+/` accepts an emptied credential —
 * verified by mutation, and the reason this helper exists rather than a second regex.
 */
function scalarValue(body, key) {
  const match = new RegExp(`^\\s*${key}:\\s*(.*?)\\s*$`, 'm').exec(body);
  return match ? match[1].replace(/^['"]|['"]$/g, '') : null;
}

/**
 * A job body with its comment and blank lines removed.
 *
 * Assertions about what a job *declares* must not be answerable by prose. The workflow comments
 * every job heavily, and the `race-integration` preamble names `TOPOS_RACE_DB_REQUIRED=1` in a
 * sentence — so a search over the raw body could find a flag in a comment rather than in an
 * `env:` block. Stripping first is what makes "does it set this?" mean what it says.
 */
const declarations = (body) =>
  body
    .split('\n')
    .filter((line) => !/^\s*#/.test(line) && line.trim() !== '')
    .join('\n');

/** A job's declared body, by name. Tolerates a missing job, so its absence fails one assertion
 * rather than crashing the helper and hiding which one. */
const declared = (name) => declarations((jobs.get(name) ?? []).join('\n'));

/**
 * A job's steps, each as its own declared slice.
 *
 * Steps are the six-space `- ` entries under `steps:`. Slicing them matters because a flag on
 * the *seed* step satisfies a job-wide search while leaving the run step without it — and then
 * `planRaceRun()` returns `run: false`, both suites take the `describe.skipIf` branch, and
 * Vitest exits 0. That is a green job which verified nothing, and it is the failure this file
 * exists to catch.
 */
function stepsOf(name) {
  const steps = [];
  let current = null;

  for (const line of jobs.get(name) ?? []) {
    if (/^ {6}- /.test(line)) {
      current = [line];
      steps.push(current);
      continue;
    }

    if (current) current.push(line);
  }

  return steps.map((step) => declarations(step.join('\n')));
}

/** The step that invokes the suites, or `undefined`. */
const runStepOf = (name) =>
  stepsOf(name).find((step) => step.includes('npm run test --'));

describe('a dedicated race database is provisioned', () => {
  const raceJobs = jobsMatching((body) => {
    const name = postgresDb(body);
    return name !== null && RACE_DB_PATTERN.test(name);
  });

  it('is exactly one job', () => {
    // Two would mean two databases to keep in step, and the second one would be the one
    // nobody updated.
    expect(
      raceJobs,
      `jobs provisioning a topos_race_ database: ${raceJobs.join(', ')}`,
    ).toHaveLength(1);
  });

  it('declares the approved name', () => {
    expect(postgresDb(declared(raceJobs[0]))).toBe('topos_race_c0de0001');
  });

  it('points every DATABASE_URL in that job at that same database', () => {
    const body = declared(raceJobs[0]);
    const expected = postgresDb(body);
    const urls = databaseUrls(body);

    // A job that migrates one database and tests another is the failure this catches.
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(nameIn(url)).toBe(expected);
  });
});

describe('the race job requires its database rather than skipping', () => {
  const [raceJob] = jobsMatching((body) => {
    const name = postgresDb(body);
    return name !== null && RACE_DB_PATTERN.test(name);
  });

  it('has a step that invokes the suites', () => {
    expect(runStepOf(raceJob)).toBeDefined();
  });

  it('sets TOPOS_RACE_DB_REQUIRED to 1 on the step that runs them', () => {
    /*
     * On the run step, not merely somewhere in the job.
     *
     * A job-wide search is satisfied by the flag landing on the *seed* step, and then the run
     * step has no flag at all: `planRaceRun()` returns `run: false`, both suites take the
     * `describe.skipIf` branch, and Vitest exits 0. The job would be green having verified
     * nothing — so "somewhere in this job" is not the assertion that matters.
     */
    expect(runStepOf(raceJob)).toMatch(/TOPOS_RACE_DB_REQUIRED:\s*['"]1['"]/);
  });

  it('is the only job that sets it anywhere', () => {
    // The flag is what turns a skipped suite into a failing one, so a second job carrying it
    // would either run the suites twice or fail for a reason belonging to the first. Searched
    // over declared bodies, so a comment mentioning the flag cannot answer this.
    const carriers = [...jobs.keys()].filter((name) =>
      /TOPOS_RACE_DB_REQUIRED:/.test(declared(name)),
    );

    expect(carriers).toEqual([raceJob]);
  });

  it('runs exactly the two approved suites, in that one step', () => {
    const step = runStepOf(raceJob);

    // Both files, on the same step. Comments are stripped before this, so a path that was
    // commented out cannot satisfy it.
    expect(step).toContain('assessment-kind-race.integration.test.js');
    expect(step).toContain('packet-tracer-lock.integration.test.js');
    expect(step).toMatch(/npm run test --/);
  });

  it('names no other suite, so the two cannot be joined by a third', () => {
    const step = runStepOf(raceJob);
    const named = [...step.matchAll(/([\w.-]+\.test\.js)/g)].map(
      (match) => match[1],
    );

    expect(named.sort()).toEqual([
      'assessment-kind-race.integration.test.js',
      'packet-tracer-lock.integration.test.js',
    ]);
  });

  it('excludes the destructive suite', () => {
    const body = declared(raceJob);

    expect(body).toMatch(/VITEST_EXCLUDE_A1H:\s*['"]1['"]/);
    expect(body).not.toContain('a1h-role-seed.test.js');
  });

  it('does not exclude the very suites it exists to run', () => {
    // If `VITEST_EXCLUDE_RACE_DB` were set here too, Vitest would find no test files and exit
    // non-zero — loud, but the cause would be two jobs disagreeing about one flag. This asserts
    // the disagreement cannot exist.
    expect(declared(raceJob)).not.toMatch(/VITEST_EXCLUDE_RACE_DB/);
  });

  it('provides the Redis that the race suite imports reach for', () => {
    // `packet-tracer.service.js` imports the BullMQ queue module at load, so the service is
    // provided rather than assumed to be unnecessary.
    expect(declared(raceJob)).toMatch(/^\s*redis:\s*$/m);
  });

  it('does not need the A1H disposable flag', () => {
    expect(declared(raceJob)).not.toContain('A1H_DISPOSABLE_DB');
  });
});

describe('the existing jobs keep their own databases', () => {
  it('leaves backend-redis on topos_ci_disposable', () => {
    const body = jobs.get('backend-redis').join('\n');

    expect(postgresDb(body)).toBe('topos_ci_disposable');
    for (const url of databaseUrls(body)) {
      expect(nameIn(url)).toBe('topos_ci_disposable');
    }
  });

  it('leaves the memory-mode job on express-app', () => {
    expect(postgresDb(jobs.get('backend').join('\n'))).toBe('express-app');
  });

  it('leaves the destructive job on topos_ci_a1h', () => {
    expect(postgresDb(jobs.get('a1h-role-seed').join('\n'))).toBe(
      'topos_ci_a1h',
    );
  });

  it('keeps the project database out of the workflow entirely', () => {
    for (const [, body] of jobs) {
      expect(body.join('\n')).not.toContain('ofppt-issam');
    }
  });
});

describe('the shared suites do not collect the race files', () => {
  for (const job of ['backend', 'backend-redis']) {
    it(`${job} sets VITEST_EXCLUDE_RACE_DB`, () => {
      // The two suites need a database of their own. Without this they would be collected by
      // the full-suite run, skip (no race database is configured there), and — in
      // `backend-redis` — break the zero-skip assertion.
      expect(declared(job)).toMatch(/VITEST_EXCLUDE_RACE_DB:\s*['"]1['"]/);
    });
  }

  it('does not set either flag at the workflow level', () => {
    /*
     * `readJobs` starts scanning at `jobs:`, so a workflow-level `env:` block is invisible to
     * every other assertion here. This one looks at the region before it. An `env:` at that
     * scope would apply to every job — which for `VITEST_EXCLUDE_RACE_DB` would empty the race
     * job's collection, and for `TOPOS_RACE_DB_REQUIRED` would arm the flag in three jobs that
     * have no race database.
     */
    const preamble = lines.slice(0, lines.indexOf('jobs:')).join('\n');

    expect(preamble).not.toMatch(/TOPOS_RACE_DB_REQUIRED/);
    expect(preamble).not.toMatch(/VITEST_EXCLUDE_RACE_DB/);
    expect(preamble).not.toMatch(/^env:\s*$/m);
  });
});

describe('the race job authenticates without a stored password, and only it does', () => {
  /*
   * The race job's PostgreSQL declares `POSTGRES_HOST_AUTH_METHOD: trust` instead of a
   * `POSTGRES_PASSWORD`. A secret scanner flagged the password literal this branch had added
   * (`ci.yml:318` in commit `ff5cfc1`), and the replacement removes the credential rather than
   * masking it.
   *
   * The safety of that rests entirely on *where* it applies: a per-run container with no
   * `volumes:`, holding only what this job creates, whose password was the published literal
   * `postgres` anyway. Upstream documents `trust` as "not recommended" for the general case, so
   * the confinement is the property worth pinning — not the setting itself.
   */
  /*
   * Matched on the **value**, not the key. `POSTGRES_HOST_AUTH_METHOD: scram-sha-256` written
   * out explicitly is a hardening, and a tripwire that red-lights a security improvement is a
   * tripwire somebody deletes.
   */
  const trustProviders = [...jobs.keys()].filter((name) =>
    /POSTGRES_HOST_AUTH_METHOD:\s*['"]?trust['"]?/.test(declared(name)),
  );

  it('is confined to the race job', () => {
    expect(
      trustProviders,
      '`POSTGRES_HOST_AUTH_METHOD: trust` must not appear outside the disposable topos_race_ ' +
        'job. It accepts any client that reaches the port without a password, which is safe ' +
        'only for a container that exists for one job. If you have deliberately changed the ' +
        'auth model for every CI database, update this test and say why in the commit message.',
    ).toEqual(['race-integration']);
  });

  it('sets the method to trust', () => {
    expect(declared('race-integration')).toMatch(
      /POSTGRES_HOST_AUTH_METHOD:\s*['"]?trust['"]?/,
    );
  });

  it('declares no POSTGRES_PASSWORD in the race job', () => {
    expect(declared('race-integration')).not.toMatch(/POSTGRES_PASSWORD/);
  });

  it('carries no password in any of its DATABASE_URLs', () => {
    // The point of the change: a connection string in this job has nothing to leak into a
    // world-readable log. Checked as text as well as parsed, because the threat this addresses
    // is a scanner reading characters, not `pg` reading a URL.
    const urls = databaseUrls(declared('race-integration'));

    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const parsed = new URL(url);

      expect(parsed.password, url).toBe('');
      expect(url, url).not.toMatch(/password=/i);
      expect(parsed.hostname, url).toBe('localhost');
      expect(parsed.port, url).toBe('5432');
      expect(nameIn(url), url).toBe('topos_race_c0de0001');
    }
  });

  it('leaves the other three services password-authenticated, in the service and in the URL', () => {
    // A guard in the other direction. `trust` was chosen for one throwaway container, and
    // stripping the credential from a service that might one day point somewhere real is exactly
    // the change this test exists to stop. Both halves are asserted because either one alone can
    // be broken without the other: `POSTGRES_PASSWORD: ''` leaves the service unable to
    // authenticate, and a URL with no password leaves the steps unable to authenticate.
    for (const job of ['backend', 'backend-redis', 'a1h-role-seed']) {
      // The value, not the presence of the key: `POSTGRES_PASSWORD: ''` leaves the service
      // unable to authenticate, and a `\S+` regex accepts it because two quote characters are
      // not whitespace.
      expect(scalarValue(declared(job), 'POSTGRES_PASSWORD'), job).toBeTruthy();

      const urls = databaseUrls(declared(job));
      expect(urls.length, job).toBeGreaterThan(0);

      for (const url of urls) {
        expect(new URL(url).password, `${job}: ${url}`).not.toBe('');
      }
    }
  });

  it('still exposes the port the steps connect to', () => {
    // The URLs are asserted to be on `localhost:5432` above, so this mapping is the one they
    // reach. Without it the job dies on ECONNREFUSED with every other assertion green.
    expect(declared('race-integration')).toMatch(
      /^\s*-\s*['"]?5432:5432['"]?\s*$/m,
    );
  });
});

describe('the Redis zero-skip assertion is untouched', () => {
  const script = fs.readFileSync(ASSERTION_SCRIPT, 'utf8');

  it('still fails the run when anything was skipped', () => {
    expect(script).toMatch(/skipped\s*>\s*0/);
    expect(script).toMatch(/process\.exit\(1\)/);
  });

  it('is still invoked by backend-redis', () => {
    expect(jobs.get('backend-redis').join('\n')).toContain(
      'assert-redis-tests-ran.mjs',
    );
  });
});
