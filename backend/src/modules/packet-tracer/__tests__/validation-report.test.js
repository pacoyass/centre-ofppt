import { describe, expect, it } from 'vitest';

import {
  authorisePublication,
  decideVerdict,
  PERCENTAGE_TOLERANCE,
  percentageMatches,
  REPORT_SCHEMA_VERSION,
} from '../domain/validation-report.js';

/**
 * Verdict rules for a Packet Tracer validation report.
 *
 * These tests exist because every failure mode found during the investigation
 * was *silent*: `fileSaveAs` returned `true`, wrote a real file, and the
 * authored content had been discarded (architecture §24.32). The suite therefore
 * pins the two things that turn a fact into a decision:
 *
 * - a file that exists is not enough — the artifact must reopen as an activity
 *   with the template's own assessment intact;
 * - the decisive signal is `getPercentageComplete()` compared against the
 *   template baseline, because that is the one value proven to move when the
 *   topology stops satisfying the assessment (12.5 → 0, §25.5).
 */

const EXPECTATIONS = {
  expectedAssessmentItemCount: 8,
  expectedPercentage: 12.5,
  expectedSha256: 'c'.repeat(64),
  artifactExists: true,
};

/** A report that passes every mandatory check. */
const goodReport = () => ({
  schemaVersion: REPORT_SCHEMA_VERSION,
  packetTracerLaunched: true,
  artifact: {
    produced: true,
    sha256: 'c'.repeat(64),
    sizeBytes: 174413,
  },
  activity: {
    isActivityFile: true,
    assessmentItemCount: 8,
    answerNetworkPresent: true,
    initialNetworkPresent: true,
    reopenSucceeded: true,
  },
  assessment: {
    percentageComplete: 12.5,
  },
  specApplied: {
    devicesAdded: 1,
    linksAdded: 0,
    instructionsApplied: true,
    timerApplied: true,
  },
  diagnostics: {
    connectivityTestCount: 0,
  },
});

describe('percentageMatches', () => {
  it('accepts an exact match', () => {
    expect(percentageMatches(12.5, 12.5)).toBe(true);
  });

  it('accepts a value inside the tolerance', () => {
    expect(percentageMatches(12.5 + PERCENTAGE_TOLERANCE / 2, 12.5)).toBe(true);
  });

  it('rejects the 12.5 → 0 drop that a broken topology produces', () => {
    // The measured signature of a topology that no longer satisfies the
    // template's assessment: removing a required device zeroed the percentage.
    expect(percentageMatches(0, 12.5)).toBe(false);
  });

  it('rejects a missing value rather than treating it as zero', () => {
    expect(percentageMatches(undefined, 12.5)).toBe(false);
    expect(percentageMatches(null, 12.5)).toBe(false);
  });
});

describe('decideVerdict — verdict classes are distinct on purpose', () => {
  it('passes a report where every mandatory check holds', () => {
    const result = decideVerdict(goodReport(), EXPECTATIONS);
    expect(result.verdict).toBe('PASSED');
    expect(result.failureCode).toBeNull();
    expect(result.checks.every((check) => check.passed)).toBe(true);
  });

  it('reports ERROR — not FAILED — when no report arrived', () => {
    // "The automation broke" must not be presented to the teacher as
    // "your exam is wrong": the two need different actions.
    const result = decideVerdict(null, EXPECTATIONS);
    expect(result.verdict).toBe('ERROR');
    expect(result.failureCode).toBe('REPORT_MISSING');
  });

  it('reports ERROR when the report version is unknown', () => {
    const report = goodReport();
    report.schemaVersion = REPORT_SCHEMA_VERSION + 1;
    expect(decideVerdict(report, EXPECTATIONS).verdict).toBe('ERROR');
  });

  it('reports ERROR when the adapter itself failed', () => {
    const report = goodReport();
    report.adapterError = 'Packet Tracer exited unexpectedly';
    const result = decideVerdict(report, EXPECTATIONS);
    expect(result.verdict).toBe('ERROR');
    expect(result.failureCode).toBe('ADAPTER_ERROR');
  });
});

describe('decideVerdict — the silent failure modes each block publication', () => {
  const expectFailedWith = (mutate, code) => {
    const report = goodReport();
    mutate(report);
    const result = decideVerdict(report, EXPECTATIONS);
    expect(result.verdict).toBe('FAILED');
    expect(result.failureCode).toBe(code);
  };

  it('blocks when no artifact was written', () => {
    expectFailedWith((report) => {
      report.artifact.produced = false;
    }, 'CHECK_ARTIFACTPRODUCED');
  });

  it('blocks when the artifact is absent from storage despite being reported', () => {
    const result = decideVerdict(goodReport(), {
      ...EXPECTATIONS,
      artifactExists: false,
    });
    expect(result.verdict).toBe('FAILED');
    expect(result.failureCode).toBe('CHECK_ARTIFACTPRODUCED');
  });

  it('blocks when the reported hash does not match the bytes received', () => {
    expectFailedWith((report) => {
      report.artifact.sha256 = 'd'.repeat(64);
    }, 'CHECK_INTEGRITYVERIFIED');
  });

  it('blocks when the file did not reopen as an activity', () => {
    expectFailedWith((report) => {
      report.activity.isActivityFile = false;
    }, 'CHECK_ACTIVITYFILEDETECTED');
  });

  it('blocks when the assessment item count differs from the template', () => {
    // A file that opens is not a valid exam: this is the check that catches an
    // artifact whose assessment layer did not survive.
    expectFailedWith((report) => {
      report.activity.assessmentItemCount = 0;
    }, 'CHECK_ASSESSMENTITEMCOUNTMATCHES');
  });

  it('blocks on the measured 12.5 → 0 percentage drop', () => {
    expectFailedWith((report) => {
      report.assessment.percentageComplete = 0;
    }, 'CHECK_ASSESSMENTPERCENTAGEMATCHES');
  });

  it('blocks when the answer network is missing', () => {
    expectFailedWith((report) => {
      report.activity.answerNetworkPresent = false;
    }, 'CHECK_ANSWERNETWORKPRESENT');
  });

  it('blocks when reopen failed', () => {
    expectFailedWith((report) => {
      report.activity.reopenSucceeded = false;
    }, 'CHECK_REOPENSUCCEEDED');
  });

  it('blocks when the reopen was never attempted, because the field is absent', () => {
    // The pessimistic default: a report that does not say the artifact was
    // reopened has not proved it was. Attempt 6 failed this check on an artifact
    // that was entirely real, which is why the handshake had to report it.
    expectFailedWith((report) => {
      delete report.activity.reopenSucceeded;
    }, 'CHECK_REOPENSUCCEEDED');
  });

  it('decides the same code whether the search failed or found nothing', () => {
    // `uiaNotes` distinguishes "the search threw a COM error" from "the element
    // was absent" for a human reading the report. It must not change the verdict:
    // the code says what the navigation concluded, and both cases conclude the
    // same thing because the element could not be produced either way.
    const absent = decideVerdict(
      (() => {
        const r = goodReport();
        delete r.activity.reopenSucceeded;
        r.diagnostics = { ...r.diagnostics, uiaNotes: [] };
        return r;
      })(),
      EXPECTATIONS,
    );
    const threw = decideVerdict(
      (() => {
        const r = goodReport();
        delete r.activity.reopenSucceeded;
        r.diagnostics = {
          ...r.diagnostics,
          lastStep: 'apps-list:module-entry',
          uiaNotes: ['apps-list:module-entry :: COMException: HRESULT E_FAIL'],
        };
        return r;
      })(),
      EXPECTATIONS,
    );

    expect(absent.failureCode).toBe('CHECK_REOPENSUCCEEDED');
    expect(threw.failureCode).toBe('CHECK_REOPENSUCCEEDED');
    expect(threw.checks.find((c) => c.id === 'reopenSucceeded').passed).toBe(
      absent.checks.find((c) => c.id === 'reopenSucceeded').passed,
    );
  });

  it('blocks when the adapter did not confirm it applied the specification', () => {
    expectFailedWith((report) => {
      report.specApplied.devicesAdded = null;
    }, 'CHECK_SPECAPPLIED');
  });
});

describe('decideVerdict — warnings inform but never block', () => {
  it('passes while warning that the template has no connectivity tests', () => {
    // `getConnectivityCount()` is 0 on all six shipped templates, so a check
    // built on it would be vacuously true — it is a warning, not a gate.
    const result = decideVerdict(goodReport(), EXPECTATIONS);
    expect(result.verdict).toBe('PASSED');
    expect(result.warnings.map((warning) => warning.id)).toContain(
      'connectivityTestsAvailable',
    );
  });

  it('passes while warning that the timer was not confirmed', () => {
    const report = goodReport();
    report.specApplied.timerApplied = false;
    const result = decideVerdict(report, EXPECTATIONS);
    expect(result.verdict).toBe('PASSED');
    expect(result.warnings.map((warning) => warning.id)).toContain(
      'timerApplied',
    );
  });

  it('reports every check, so the teacher sees which assumption broke', () => {
    const report = goodReport();
    report.assessment.percentageComplete = 0;
    const result = decideVerdict(report, EXPECTATIONS);
    expect(result.checks).toHaveLength(10);
    expect(result.checks.filter((check) => !check.passed)).toHaveLength(1);
  });
});

describe('authorisePublication — a pass alone is not enough', () => {
  const currentHash = 'f'.repeat(64);
  const run = (overrides = {}) => ({
    status: 'PASSED',
    definitionHash: currentHash,
    artifactId: 'artifact-1',
    ...overrides,
  });

  it('authorises a passed run whose hash is still current', () => {
    expect(
      authorisePublication(run(), { currentDefinitionHash: currentHash }),
    ).toEqual({
      authorised: true,
      reason: null,
    });
  });

  it('refuses when there is no run at all', () => {
    expect(
      authorisePublication(null, { currentDefinitionHash: currentHash }),
    ).toEqual({
      authorised: false,
      reason: 'NO_TEST_RUN',
    });
  });

  it('refuses a run that did not pass', () => {
    expect(
      authorisePublication(run({ status: 'FAILED' }), {
        currentDefinitionHash: currentHash,
      }),
    ).toEqual({
      authorised: false,
      reason: 'TEST_NOT_PASSED',
    });
  });

  it('refuses a pass with no artifact behind it', () => {
    expect(
      authorisePublication(run({ artifactId: null }), {
        currentDefinitionHash: currentHash,
      }),
    ).toEqual({
      authorised: false,
      reason: 'ARTIFACT_MISSING',
    });
  });

  it('refuses a stale pass — the definition changed after the test', () => {
    // This is the gap the hash exists to close: a teacher could otherwise test,
    // edit the topology, and publish the edited exam on the earlier result.
    expect(
      authorisePublication(run(), { currentDefinitionHash: '0'.repeat(64) }),
    ).toEqual({
      authorised: false,
      reason: 'TEST_STALE',
    });
  });
});
