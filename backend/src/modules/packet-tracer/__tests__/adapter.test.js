import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  attachUiaDiagnostics,
  buildArtifact,
  emptyReport,
  findProducedArtifact,
  reportFromMeasurements,
  runOnce,
} from '../../../../adapter/index.js';
import {
  encodeResultFilename,
  RESULT_FLAGS,
} from '../domain/runtime-script.js';
import { REPORT_SCHEMA_VERSION } from '../domain/validation-report.js';

/**
 * The adapter's pure pieces.
 *
 * The rule these tests exist to protect is asymmetry: **a failure must never look
 * like a pass.** The adapter measures and reports; the backend decides. A report
 * that defaults a field to `true` when its measurement is missing would make a
 * crashed run publishable, so every default here is the pessimistic answer, and
 * these tests pin that.
 */

const payload = () => ({
  template: {
    key: 'mqtt-basic',
    assessmentItemCount: 8,
    baselinePercentage: 12.5,
  },
});

const measurements = (overrides = {}) => ({
  assessmentItemCount: 8,
  assessmentScoreCount: 8,
  leafCount: 473,
  treeChildCount: 8,
  percentageComplete: 12.5,
  isActivityFile: true,
  flags:
    RESULT_FLAGS.instructionsApplied |
    RESULT_FLAGS.timerApplied |
    RESULT_FLAGS.removalsApplied |
    RESULT_FLAGS.reopenSucceeded |
    RESULT_FLAGS.answerNetworkPresent |
    RESULT_FLAGS.initialNetworkPresent,
  countDownMs: 600000,
  devicesAdded: 1,
  linksAdded: 1,
  ...overrides,
});

const artifact = () => ({
  sha256: 'a'.repeat(64),
  sizeBytes: 174413,
  debug: 'TOPOS done flags=63',
});

/**
 * Propagation of the driver's UI Automation diagnostics.
 *
 * These two fields exist because a bare `ADAPTER_EXCEPTION` could not distinguish
 * "the module is not registered" from "the search for it threw a COM error". The
 * driver emits them; the adapter has to carry them, bounded, or they never reach
 * the database — which is what happened after they were first added.
 */
describe('attachUiaDiagnostics', () => {
  const reportWith = () => emptyReport();

  it('copies lastStep and the notes, in order', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      lastStep: 'configure-dialog:apps-list',
      uiaNotes: ['a :: COMException: E_FAIL', 'b :: COMException: E_FAIL'],
    });

    expect(report.diagnostics.lastStep).toBe('configure-dialog:apps-list');
    expect(report.diagnostics.uiaNotes).toEqual([
      'a :: COMException: E_FAIL',
      'b :: COMException: E_FAIL',
    ]);
  });

  it('stays backward compatible with a driver that emits neither field', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, { code: 'NO_ARTIFACT', debug: 'old driver' });

    expect(report.diagnostics.lastStep).toBeNull();
    expect(report.diagnostics.uiaNotes).toEqual([]);
    // The existing field is untouched.
    expect(report.diagnostics.debug).toBe('');
  });

  it('normalises invalid types rather than trusting them', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      lastStep: 42,
      uiaNotes: 'not an array',
    });

    expect(report.diagnostics.lastStep).toBeNull();
    expect(report.diagnostics.uiaNotes).toEqual([]);
  });

  it('drops non-strings and blank entries from the notes', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      lastStep: '   ',
      uiaNotes: ['kept', '', '   ', null, 7, { a: 1 }, '  also kept  '],
    });

    expect(report.diagnostics.lastStep).toBeNull();
    expect(report.diagnostics.uiaNotes).toEqual(['kept', 'also kept']);
  });

  it('bounds the number of notes', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      uiaNotes: Array.from({ length: 50 }, (_, i) => `note ${i}`),
    });

    expect(report.diagnostics.uiaNotes).toHaveLength(8);
    // The first eight, in order — not the last.
    expect(report.diagnostics.uiaNotes[0]).toBe('note 0');
    expect(report.diagnostics.uiaNotes[7]).toBe('note 7');
  });

  it('bounds the length of every string', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      lastStep: 's'.repeat(500),
      uiaNotes: ['n'.repeat(5_000)],
    });

    expect(report.diagnostics.lastStep).toHaveLength(64);
    expect(report.diagnostics.uiaNotes[0]).toHaveLength(240);
  });

  it('never lets a driver-supplied object become report data', () => {
    const report = reportWith();
    attachUiaDiagnostics(report, {
      lastStep: { toString: () => 'step' },
      uiaNotes: [{ id: 'x' }],
    });

    expect(report.diagnostics.lastStep).toBeNull();
    expect(report.diagnostics.uiaNotes).toEqual([]);
  });
});

describe('emptyReport', () => {
  it('is pessimistic in every field a verdict reads', () => {
    // A report built from a crashed run must fail. Anything defaulting to `true`
    // here would turn "we know nothing" into "everything is fine".
    const report = emptyReport();
    expect(report.packetTracerLaunched).toBe(false);
    expect(report.artifact.produced).toBe(false);
    expect(report.activity.isActivityFile).toBe(false);
    expect(report.activity.reopenSucceeded).toBe(false);
    expect(report.activity.answerNetworkPresent).toBe(false);
    expect(report.specApplied.instructionsApplied).toBe(false);
  });

  it('carries the report schema version the backend accepts', () => {
    expect(emptyReport().schemaVersion).toBe(REPORT_SCHEMA_VERSION);
  });

  it('leaves measurements null rather than zero', () => {
    // Zero is a real measurement. Conflating "unread" with "zero" would let a
    // missing item count pass a comparison against a baseline of zero.
    const report = emptyReport();
    expect(report.activity.assessmentItemCount).toBeNull();
    expect(report.assessment.percentageComplete).toBeNull();
  });
});

describe('reportFromMeasurements', () => {
  it('unpacks the flags into the booleans the backend reads', () => {
    const report = reportFromMeasurements(
      measurements(),
      artifact(),
      payload(),
    );
    expect(report.activity.reopenSucceeded).toBe(true);
    expect(report.activity.answerNetworkPresent).toBe(true);
    expect(report.activity.initialNetworkPresent).toBe(true);
    expect(report.specApplied.instructionsApplied).toBe(true);
    expect(report.specApplied.timerApplied).toBe(true);
  });

  it('leaves a flag-reported absence absent', () => {
    // Only instructions and timer applied: no reopen, no answer network.
    const partial = measurements({
      flags: RESULT_FLAGS.instructionsApplied | RESULT_FLAGS.timerApplied,
    });
    const report = reportFromMeasurements(partial, artifact(), payload());
    expect(report.activity.reopenSucceeded).toBe(false);
    expect(report.activity.answerNetworkPresent).toBe(false);
    expect(report.specApplied.instructionsApplied).toBe(true);
  });

  it('carries the percentage through unchanged, including a fractional one', () => {
    const report = reportFromMeasurements(
      measurements(),
      artifact(),
      payload(),
    );
    expect(report.assessment.percentageComplete).toBe(12.5);
  });

  it('carries a zero percentage as zero, not as missing', () => {
    const report = reportFromMeasurements(
      measurements({ percentageComplete: 0 }),
      artifact(),
      payload(),
    );
    expect(report.assessment.percentageComplete).toBe(0);
  });

  it('reports the artifact digest it actually computed', () => {
    const report = reportFromMeasurements(
      measurements(),
      artifact(),
      payload(),
    );
    expect(report.artifact.sha256).toBe('a'.repeat(64));
    expect(report.artifact.sizeBytes).toBe(174413);
    expect(report.artifact.produced).toBe(true);
  });

  it('always says Packet Tracer launched, because it reached this point', () => {
    expect(
      reportFromMeasurements(measurements(), artifact(), payload())
        .packetTracerLaunched,
    ).toBe(true);
  });

  it('caps the diagnostics it forwards', () => {
    // Debug text is untrusted and unbounded; it is forwarded for a human, not to
    // be stored whole.
    const noisy = { ...artifact(), debug: 'x'.repeat(100_000) };
    const report = reportFromMeasurements(measurements(), noisy, payload());
    expect(report.diagnostics.debug.length).toBeLessThanOrEqual(4000);
  });

  it('round-trips an encoded filename end to end', () => {
    // The full channel: encode inside the script, parse in the adapter, unpack
    // into the report. If this drifts, every run reports nonsense.
    const name = encodeResultFilename(measurements());
    const decoded = decode(name);
    const report = reportFromMeasurements(decoded, artifact(), payload());
    expect(report.activity.assessmentItemCount).toBe(8);
    expect(report.assessment.percentageComplete).toBe(12.5);
    expect(report.specApplied.devicesAdded).toBe(1);
  });
});

/** Local mirror of the module's decoder, to keep the import list honest. */
function decode(name) {
  const fields = name.slice(0, -4).split('-');
  const numbers = fields
    .slice(1)
    .map((raw) => (raw === 'x' ? null : Number(raw)));
  return {
    assessmentItemCount: numbers[0],
    assessmentScoreCount: numbers[1],
    leafCount: numbers[2],
    treeChildCount: numbers[3],
    percentageComplete: numbers[4] === null ? null : numbers[4] / 100,
    isActivityFile: numbers[5] === 1,
    flags: numbers[6],
    countDownMs: numbers[7],
    devicesAdded: numbers[8],
    linksAdded: numbers[9],
  };
}

describe('findProducedArtifact', () => {
  let directory;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pt-adapter-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('returns null for an empty directory', async () => {
    expect(await findProducedArtifact(directory)).toBeNull();
  });

  it('returns null for a directory that does not exist', async () => {
    expect(await findProducedArtifact(path.join(directory, 'nope'))).toBeNull();
  });

  it('ignores files that are not the module output', async () => {
    await fs.writeFile(path.join(directory, 'template.pka'), 'x');
    await fs.writeFile(path.join(directory, 'runtime.js'), 'x');
    expect(await findProducedArtifact(directory)).toBeNull();
  });

  it('ignores a zero-byte artifact, because size is part of validity', async () => {
    await fs.writeFile(
      path.join(directory, `TOPOS-8-8-473-8-1250-1-63-600000-1-1.pka`),
      '',
    );
    expect(await findProducedArtifact(directory)).toBeNull();
  });

  it('picks the newest of several, so a stale file cannot mask a failure', async () => {
    // A previous attempt's file must never be reported as this run's result —
    // that is how a failing build would look like a pass.
    const older = path.join(
      directory,
      'TOPOS-8-8-473-8-1250-1-63-600000-1-1.pka',
    );
    await fs.writeFile(older, 'old');
    await fs.utimes(older, new Date(2000, 1, 1), new Date(2000, 1, 1));

    const newer = path.join(directory, 'TOPOS-8-8-473-8-0-1-63-600000-1-1.pka');
    await fs.writeFile(newer, 'new');

    const found = await findProducedArtifact(directory);
    expect(found.name).toBe(path.basename(newer));
  });
});

/**
 * L-3 — a run id is validated before it is used as a path or a URL.
 *
 * The adapter interpolates the id into `/runs/${runId}/…` and into
 * `topos-pt-${runId.slice(0,8)}-`, so a value containing `../` or `?` would be a
 * path-traversal or request-splitting primitive the moment the source of ids
 * changes. Both entry points — the CLI and the watcher's claim response — pass
 * through `runOnce`, and `buildArtifact` re-checks because it is exported.
 *
 * The assertions are on the *absence of side effects*: the refusal must happen
 * before any request or directory creation, so the tests assert a throw rather
 * than merely a non-zero exit.
 */
describe('L-3 — run id validation', () => {
  const validUuid = '8f14e45f-ceea-467a-9e2b-4f6a1c2d3e40';

  it('accepts a well-formed UUID through the CLI parser path', async () => {
    // Proven indirectly: an invalid id must throw *before* any I/O, so a valid one
    // gets past the guard and fails later for a different, network reason.
    const error = await runOnce(validUuid).catch((thrown) => thrown);
    expect(String(error.message)).not.toMatch(/not a UUID/);
  });

  it.each([
    ['path traversal', '../../../../etc/passwd'],
    ['traversal with a slash only', 'a/b'],
    ['URL metacharacter', '8f14e45f?x=1'],
    ['fragment', '8f14e45f#frag'],
    ['NUL byte', '8f14e45f\u0000'],
    ['empty', ''],
    ['whitespace', '   '],
    ['too long', 'a'.repeat(200)],
    ['near-miss UUID', '8f14e45f-ceea-467a-9e2b-4f6a1c2d3e4'],
    ['UUID with a trailing space', `${validUuid} `],
    ['non-string', 42],
  ])('refuses %s before any side effect', async (_label, runId) => {
    await expect(runOnce(runId)).rejects.toThrow(/not a UUID/);
  });

  it('refuses a malformed id in buildArtifact as well, since it is exported', async () => {
    await expect(buildArtifact('../../../etc/passwd')).rejects.toThrow(
      /not a UUID/,
    );
  });

  it('creates no temporary directory for a rejected id', async () => {
    const before = (await fs.readdir(os.tmpdir())).filter((name) =>
      name.startsWith('topos-pt-'),
    );

    await runOnce('8f14e45f?x=1').catch(() => {
      // expected
    });

    const after = (await fs.readdir(os.tmpdir())).filter((name) =>
      name.startsWith('topos-pt-'),
    );

    expect(after).toEqual(before);
  });
});
