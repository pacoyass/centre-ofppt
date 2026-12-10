/**
 * Verdict rules for a Packet Tracer validation report.
 *
 * ## The principle
 *
 * A file that exists is not a valid exam. The adapter reports facts; this module
 * decides whether those facts are *sufficient*. The separation matters because
 * the failure modes found during the investigation were all silent: `fileSaveAs`
 * returned `true` and wrote a real file while the authored content had been
 * discarded (architecture §24.32). Trusting a boolean would have shipped exams
 * with no assessment at all.
 *
 * ## The decisive signal
 *
 * `getPercentageComplete()` read back from the *produced* artifact must equal
 * the template's own baseline. That signal was proven sensitive: removing a
 * required device from `mqttdemo.pka` moved it from 12.5 to 0 (§25.5), while
 * adding an unrelated device left it unchanged. It therefore detects exactly the
 * failure TOPOS must catch — a topology that no longer satisfies the template's
 * assessment — and does not fire on harmless additions.
 *
 * `getConnectivityCount()` is deliberately **not** used: it is 0 on all six
 * shipped templates, so any check built on it would be vacuously true.
 */

/** Bumped when the report shape changes. Older reports must not pass. */
export const REPORT_SCHEMA_VERSION = 1;

/**
 * Absolute tolerance on the percentage comparison, in percentage points.
 *
 * Integer comparisons would be brittle across Packet Tracer builds that report
 * 12.5 as 12 or 12.50; a tenth of a point is far below the granularity of any
 * real assessment item (the smallest observed step is 12.5 on an 8-item
 * activity) and far above float noise.
 */
export const PERCENTAGE_TOLERANCE = 0.1;

/** Mandatory checks, in the order they are reported. */
export const CHECK_IDS = Object.freeze([
  'packetTracerLaunched',
  'artifactProduced',
  'integrityVerified',
  'activityFileDetected',
  'assessmentItemCountMatches',
  'assessmentPercentageMatches',
  'answerNetworkPresent',
  'initialNetworkPresent',
  'reopenSucceeded',
  'specApplied',
]);

/** Checks that never block publication but are surfaced to the teacher. */
export const WARNING_IDS = Object.freeze([
  'connectivityTestsAvailable',
  'timerApplied',
  'instructionsApplied',
]);

const isFiniteNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value);

const asBool = (value) => value === true;

/**
 * Compares a reported percentage against the template baseline.
 *
 * @param {unknown} actual
 * @param {number} expected
 * @returns {boolean}
 */
export function percentageMatches(actual, expected) {
  if (!isFiniteNumber(actual) || !isFiniteNumber(expected)) return false;
  return Math.abs(actual - expected) <= PERCENTAGE_TOLERANCE;
}

/**
 * Decides the verdict for one adapter report.
 *
 * Returns a verdict plus the full per-check list, so the teacher sees *which*
 * assumption broke rather than a bare "failed". Every check carries the values
 * it was decided on; none of them carries a filesystem path.
 *
 * @param {unknown} report the adapter's structured report
 * @param {{
 *   expectedAssessmentItemCount:number,
 *   expectedPercentage:number,
 *   expectedSha256?:string|null,
 *   artifactExists:boolean,
 * }} expectations
 * @returns {{
 *   verdict:'PASSED'|'FAILED'|'ERROR',
 *   checks:Array<{id:string,passed:boolean,detail:string}>,
 *   warnings:Array<{id:string,detail:string}>,
 *   failureCode:string|null,
 *   failureMessage:string|null,
 * }}
 */
export function decideVerdict(report, expectations) {
  const checks = [];
  const warnings = [];

  const record = (id, passed, detail) => checks.push({ id, passed, detail });

  if (report === null || typeof report !== 'object' || Array.isArray(report)) {
    return {
      verdict: 'ERROR',
      checks: [],
      warnings: [],
      failureCode: 'REPORT_MISSING',
      failureMessage: 'The automation adapter returned no validation report.',
    };
  }

  if (report.schemaVersion !== REPORT_SCHEMA_VERSION) {
    return {
      verdict: 'ERROR',
      checks: [],
      warnings: [],
      failureCode: 'REPORT_VERSION',
      failureMessage:
        'The automation adapter returned a validation report this backend cannot read.',
    };
  }

  // An adapter-side error is not an exam failure. Reporting it as ERROR keeps
  // "the teacher's exam is wrong" separate from "the automation broke", which is
  // the difference between "fix your topology" and "retry".
  if (typeof report.adapterError === 'string' && report.adapterError !== '') {
    return {
      verdict: 'ERROR',
      checks: [],
      warnings: [],
      failureCode: 'ADAPTER_ERROR',
      failureMessage:
        'Packet Tracer automation did not complete. The exam was not evaluated.',
    };
  }

  const artifact = report.artifact ?? {};

  record(
    'packetTracerLaunched',
    asBool(report.packetTracerLaunched),
    asBool(report.packetTracerLaunched)
      ? 'Packet Tracer started.'
      : 'Packet Tracer did not start.',
  );

  record(
    'artifactProduced',
    asBool(artifact.produced) &&
      expectations.artifactExists &&
      isFiniteNumber(artifact.sizeBytes) &&
      artifact.sizeBytes > 0,
    asBool(artifact.produced) && expectations.artifactExists
      ? `Artifact written (${artifact.sizeBytes ?? 'unknown'} bytes).`
      : 'No artifact was written.',
  );

  // The adapter's own digest is advisory; the backend recomputes over the bytes
  // it actually received. A mismatch means the file changed in transit or the
  // adapter lied, and either way the artifact must not be published.
  const integrityExpected = expectations.expectedSha256 ?? null;
  const integrityOk =
    integrityExpected === null
      ? typeof artifact.sha256 === 'string' &&
        /^[0-9a-f]{64}$/.test(artifact.sha256)
      : artifact.sha256 === integrityExpected;
  record(
    'integrityVerified',
    integrityOk,
    integrityOk
      ? 'SHA-256 verified.'
      : 'The artifact hash did not match the bytes received.',
  );

  const activity = report.activity ?? {};
  record(
    'activityFileDetected',
    asBool(activity.isActivityFile),
    asBool(activity.isActivityFile)
      ? 'The artifact reopened as a Packet Tracer activity.'
      : 'The artifact did not reopen as an activity file.',
  );

  const itemsOk =
    Number.isInteger(activity.assessmentItemCount) &&
    activity.assessmentItemCount === expectations.expectedAssessmentItemCount;
  record(
    'assessmentItemCountMatches',
    itemsOk,
    itemsOk
      ? `${activity.assessmentItemCount} assessment items present.`
      : `Expected ${expectations.expectedAssessmentItemCount} assessment items, found ${activity.assessmentItemCount ?? 'none'}.`,
  );

  const provider = report.assessment ?? {};
  const percentageOk = percentageMatches(
    provider.percentageComplete,
    expectations.expectedPercentage,
  );
  record(
    'assessmentPercentageMatches',
    percentageOk,
    percentageOk
      ? `Assessment percentage matches the template baseline (${expectations.expectedPercentage}%).`
      : `Assessment percentage is ${provider.percentageComplete ?? 'unknown'}%, but the template baseline is ${expectations.expectedPercentage}%. The topology does not satisfy the template's assessment.`,
  );

  record(
    'answerNetworkPresent',
    asBool(activity.answerNetworkPresent),
    asBool(activity.answerNetworkPresent)
      ? 'Answer network present.'
      : 'The activity has no answer network.',
  );
  record(
    'initialNetworkPresent',
    asBool(activity.initialNetworkPresent),
    asBool(activity.initialNetworkPresent)
      ? 'Initial network present.'
      : 'The activity has no initial network.',
  );
  record(
    'reopenSucceeded',
    asBool(activity.reopenSucceeded),
    asBool(activity.reopenSucceeded)
      ? 'The artifact was reopened and read back.'
      : 'The artifact could not be reopened.',
  );

  const spec = report.specApplied ?? {};
  const specOk =
    asBool(spec.instructionsApplied) &&
    Number.isInteger(spec.devicesAdded) &&
    spec.devicesAdded >= 0 &&
    Number.isInteger(spec.linksAdded) &&
    spec.linksAdded >= 0;
  record(
    'specApplied',
    specOk,
    specOk
      ? `Applied: ${spec.devicesAdded} devices, ${spec.linksAdded} links.`
      : 'The adapter did not confirm it applied the specification.',
  );

  // ---- warnings (never blocking) -------------------------------------------
  const connectivity = report.diagnostics ?? {};
  warnings.push({
    id: 'connectivityTestsAvailable',
    detail:
      isFiniteNumber(connectivity.connectivityTestCount) &&
      connectivity.connectivityTestCount > 0
        ? `${connectivity.connectivityTestCount} connectivity tests available.`
        : 'This template has no connectivity tests, so connectivity was not graded.',
  });
  warnings.push({
    id: 'timerApplied',
    detail: asBool(spec.timerApplied)
      ? 'Timer applied.'
      : 'The timer was not confirmed applied.',
  });
  warnings.push({
    id: 'instructionsApplied',
    detail: asBool(spec.instructionsApplied)
      ? 'Instructions applied.'
      : 'Instructions were not confirmed applied.',
  });

  const failed = checks.filter((check) => !check.passed);
  if (failed.length === 0) {
    return {
      verdict: 'PASSED',
      checks,
      warnings,
      failureCode: null,
      failureMessage: null,
    };
  }

  const first = failed[0];
  return {
    verdict: 'FAILED',
    checks,
    warnings,
    failureCode: `CHECK_${first.id.toUpperCase()}`,
    failureMessage: first.detail,
  };
}

/**
 * True when a test run may authorise publication.
 *
 * Kept next to `decideVerdict` so the two cannot drift: a run passes only when
 * the verdict is `PASSED` **and** the hash it validated is still the version's
 * current hash. The caller supplies the current hash because only it knows how
 * to compute one for the live definition.
 *
 * @param {{status:string, definitionHash:string, artifactId:string|null}} run
 * @param {{currentDefinitionHash:string}} context
 * @returns {{authorised:boolean, reason:string|null}}
 */
export function authorisePublication(run, context) {
  if (!run) return { authorised: false, reason: 'NO_TEST_RUN' };
  if (run.status !== 'PASSED')
    return { authorised: false, reason: 'TEST_NOT_PASSED' };
  if (!run.artifactId) return { authorised: false, reason: 'ARTIFACT_MISSING' };
  if (run.definitionHash !== context.currentDefinitionHash) {
    return { authorised: false, reason: 'TEST_STALE' };
  }
  return { authorised: true, reason: null };
}
