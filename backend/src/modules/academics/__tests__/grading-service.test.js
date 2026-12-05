import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ZERO_REASON } from '../domain/grading.js';

/**
 * Submission and grading — `business_rules.md` § 6.7 and the owner's direction
 * of 2026-12-02.
 *
 * The properties under test are the ones that decide whether a student can be
 * misgraded:
 *
 * 1. the score is the sum of the engine's awards, never a client value;
 * 2. `Σ AnswerGrade.awardedPoints === AttemptResult.score` (BR-6.4);
 * 3. a repeat submission is a read, not a second grading pass (BR-6.5);
 * 4. exhaustion abandons the whole transaction, so no grade and no result exist
 *    and the attempt stays submittable.
 *
 * `prisma` is mocked at the module boundary, following the academic suites in
 * this repository: assertions are on the payloads the service hands to the
 * client, not on a database. The **grading engine itself is not mocked** — the
 * exhaustion case is driven through the real engine by lowering the cover budget
 * through the seam the service exposes.
 */

const { prismaMock, calls, state } = vi.hoisted(() => {
  const record = [];
  const shared = {
    attempt: null,
    existingResult: null,
    // The revision actually stored in the database. Defaults to whatever the
    // read returned, so a test can move it to simulate a concurrent writer.
    dbRevision: null,
  };

  const tx = {
    attempt: {
      findUnique: (args) => {
        record.push({ method: 'attempt.findUnique', args });
        return Promise.resolve(shared.attempt);
      },
      updateMany: (args) => {
        record.push({ method: 'attempt.updateMany', args });
        // The CAS succeeds only when the revision the caller read is still the
        // revision stored in the database.
        const current = shared.dbRevision ?? shared.attempt?.revision;

        // Two CAS shapes reach this mock: the deadline finalization's
        // `IN_PROGRESS → EXPIRED` (guarded on the revision) and the grading
        // path's `→ GRADED`.
        if (args.data?.status === 'EXPIRED') {
          return Promise.resolve({
            count: args.where.revision === current ? 1 : 0,
          });
        }

        return Promise.resolve({
          count:
            args.where.revision === undefined || args.where.revision === current
              ? 1
              : 0,
        });
      },
    },
    // `SELECT … FOR UPDATE` at the top of the finalization transaction. A tagged
    // template, so the first argument is the string array and the rest are the
    // interpolated values.
    $queryRaw: (_strings, ...values) => {
      record.push({ method: 'attempt.lock', args: { values } });
      return Promise.resolve([]);
    },
    attemptResult: {
      findUnique: (args) => {
        record.push({ method: 'attemptResult.findUnique', args });
        return Promise.resolve(shared.existingResult);
      },
      create: (args) => {
        record.push({ method: 'attemptResult.create', args });
        return Promise.resolve({ id: 'result-1', ...args.data });
      },
    },
    answerGrade: {
      create: (args) => {
        record.push({ method: 'answerGrade.create', args });
        return Promise.resolve({ id: `grade-${record.length}`, ...args.data });
      },
    },
  };

  // The submit path pre-reads the attempt on the global client to decide whether
  // the window has closed before it opens the grading transaction.
  const prismaRoot = {
    $transaction: (fn) => fn(tx),
    attempt: {
      findUnique: (args) => {
        record.push({ method: 'root.attempt.findUnique', args });
        return Promise.resolve(shared.attempt);
      },
    },
  };

  return {
    prismaMock: prismaRoot,
    calls: record,
    state: shared,
  };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: prismaMock }));

vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditAction: new Proxy({}, { get: (_t, key) => String(key) }),
  AuditService: { log: vi.fn().mockResolvedValue(undefined) },
}));

const { GradingService, GradingUnavailableError, gradeAnswersForVersion } =
  await import('../services/grading.service.js');

// The mocked audit sink, so the log-after-commit rule is observable.
const { AuditService } = await import('../../../core/utils/audit.service.js');

const { Decimal } = Prisma;

/** @param {string} method @returns {object[]} */
const callsFor = (method) => calls.filter((call) => call.method === method);

/** A published version with one short-text question worth 4.00. */
function version(overrides = {}) {
  return {
    id: 'v1',
    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
    totalPoints: new Decimal('4.00'),
    questions: [
      {
        id: 'q1',
        position: 1,
        type: 'SHORT_TEXT',
        points: new Decimal('4.00'),
        gradingConfig: { trimWhitespace: true, caseSensitive: false },
        options: [],
        accepted: [{ value: 'OSPF' }],
      },
    ],
    ...overrides,
  };
}

/** The § 6.6 tie-break shape: g1 + g2 (2 points) beats g3 (1 point). */
function denseVersion() {
  return version({
    totalPoints: new Decimal('3.00'),
    questions: [
      {
        id: 'q-dense',
        position: 1,
        type: 'CISCO_CLI',
        points: new Decimal('3.00'),
        gradingConfig: {
          matchMode: 'TOKEN_GROUPS',
          allowExtraTokens: false,
          groups: [
            { id: 'g1', points: 1, anyOf: ['a'] },
            { id: 'g2', points: 1, anyOf: ['b'] },
            { id: 'g3', points: 1, anyOf: ['a b'] },
          ],
        },
        options: [],
        accepted: [],
      },
    ],
  });
}

const DENSE_ANSWER = [
  {
    id: 'ans-dense',
    questionId: 'q-dense',
    textAnswer: 'a b',
    selections: [],
  },
];

function attempt(overrides = {}) {
  return {
    id: 'a1',
    status: 'IN_PROGRESS',
    revision: 3,
    studentProfileId: 'sp-1',
    assessmentVersionId: 'v1',
    submittedAt: null,
    // An hour from the fixture's `now`, so the deadline never interferes with a
    // test that is not about the deadline. Deadline tests pass their own value.
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    assessmentVersion: version(),
    answers: [
      { id: 'ans-1', questionId: 'q1', textAnswer: '  ospf ', selections: [] },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  calls.length = 0;
  state.attempt = attempt();
  state.existingResult = null;
  state.dbRevision = null;
  AuditService.log.mockClear();
});

describe('gradeAnswersForVersion — aggregation (§ 6.7)', () => {
  it('sums the engine awards and keeps the authored answer out of the total', () => {
    const graded = gradeAnswersForVersion(version(), attempt().answers);

    expect(graded.score.toString()).toBe('4');
    expect(graded.rows).toHaveLength(1);
    expect(graded.rows[0].awardedPoints.toString()).toBe('4');
    expect(graded.strategy).toBe('SHORT_TEXT_V1');
  });

  it('grades an unanswered question as NO_ANSWER without inventing a row', () => {
    const graded = gradeAnswersForVersion(version(), []);

    // The score covers the whole version, but `AnswerGrade.answerId` is a real
    // foreign key, so a question with no answer row carries no grade row.
    expect(graded.score.toString()).toBe('0');
    expect(graded.rows).toHaveLength(0);
    expect(graded.exhaustedQuestionIds).toEqual([]);
  });

  it('reports exhaustion by question id instead of scoring it', () => {
    const graded = gradeAnswersForVersion(denseVersion(), DENSE_ANSWER, {
      coverStateLimit: 1,
    });

    expect(graded.exhaustedQuestionIds).toEqual(['q-dense']);
    expect(graded.score.toString()).toBe('0');
  });

  it('keeps exhaustion distinct from every ordinary zero', () => {
    expect(ZERO_REASON.COVER_SEARCH_EXHAUSTED).toBe('COVER_SEARCH_EXHAUSTED');
    expect(ZERO_REASON.COVER_SEARCH_EXHAUSTED).not.toBe(
      ZERO_REASON.COVER_INCOMPLETE,
    );
    expect(ZERO_REASON.COVER_SEARCH_EXHAUSTED).not.toBe(ZERO_REASON.EMPTY);
    expect(ZERO_REASON.COVER_SEARCH_EXHAUSTED).not.toBe(ZERO_REASON.NO_ANSWER);
  });
});

describe('submitAndGrade — the happy path', () => {
  it('writes one grade per answer, one result, and finalises the attempt', async () => {
    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
      actor: { userId: 'u1' },
    });

    expect(outcome.outcome).toBe('graded');

    const grade = callsFor('answerGrade.create')[0].args.data;
    expect(grade).toMatchObject({
      answerId: 'ans-1',
      questionId: 'q1',
      attemptId: 'a1',
      gradingStrategy: 'SHORT_TEXT_V1',
      source: 'AUTO',
    });
    expect(grade.awardedPoints.toString()).toBe('4');
    expect(grade.maxPoints.toString()).toBe('4');
    expect(grade.gradingEngineVersion).toBe('1');
    expect(Array.isArray(grade.breakdown)).toBe(true);

    const result = callsFor('attemptResult.create')[0].args.data;
    expect(result.score.toString()).toBe('4');
    expect(result.maxScore.toString()).toBe('4');
    expect(result.percentage.toString()).toBe('100');
    expect(result.publishedAt).toBeNull();

    const update = callsFor('attempt.updateMany')[0].args;
    expect(update.where).toMatchObject({ id: 'a1', revision: 3 });
    expect(update.data.status).toBe('GRADED');
  });

  it('keeps Σ AnswerGrade.awardedPoints equal to the result score (BR-6.4)', async () => {
    await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    const summed = callsFor('answerGrade.create')
      .map((call) => call.args.data.awardedPoints)
      .reduce((total, value) => total.plus(value), new Decimal(0));

    expect(
      summed.equals(callsFor('attemptResult.create')[0].args.data.score),
    ).toBe(true);
  });

  it('never publishes the result on submission', async () => {
    await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(
      callsFor('attemptResult.create')[0].args.data.publishedAt,
    ).toBeNull();
  });
});

describe('submitAndGrade — idempotency (BR-6.5)', () => {
  it('returns the stored result for an already graded attempt without regrading', async () => {
    state.attempt = attempt({ status: 'GRADED', submittedAt: new Date() });
    state.existingResult = { id: 'result-1', score: new Decimal('4.00') };

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('already');
    expect(callsFor('answerGrade.create')).toHaveLength(0);
    expect(callsFor('attemptResult.create')).toHaveLength(0);
    expect(callsFor('attempt.updateMany')).toHaveLength(0);
  });

  it('refuses a graded attempt that has no result row', async () => {
    state.attempt = attempt({ status: 'GRADED' });
    state.existingResult = null;

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_ALREADY_FINALIZED' });

    expect(callsFor('attemptResult.create')).toHaveLength(0);
  });

  it('abandons the result when the CAS loses the race', async () => {
    // Another writer moved the attempt after it was read: the row now holds
    // revision 4 while the service read revision 3.
    state.attempt = attempt({ revision: 3 });
    state.dbRevision = 4;

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_SUBMIT_RACE' });
  });
});

describe('submitAndGrade — exhaustion fails closed', () => {
  it('writes nothing when an answer cannot be decided', async () => {
    // The real engine, driven into exhaustion by a one-node budget. That seam is
    // what lets this exercise the production path instead of a stub.
    state.attempt = attempt({
      assessmentVersion: denseVersion(),
      answers: DENSE_ANSWER,
    });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
        coverStateLimit: 1,
      }),
    ).rejects.toBeInstanceOf(GradingUnavailableError);

    // The whole point: nothing was persisted, so the attempt stays submittable.
    expect(callsFor('answerGrade.create')).toHaveLength(0);
    expect(callsFor('attemptResult.create')).toHaveLength(0);
    expect(callsFor('attempt.updateMany')).toHaveLength(0);
  });

  it('grades the same attempt normally at the production budget', async () => {
    // Same shape, no override. This is what makes the exhausted outcome above
    // unambiguous rather than a permanently broken case.
    state.attempt = attempt({
      assessmentVersion: denseVersion(),
      answers: DENSE_ANSWER,
    });

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('graded');
    // g1 + g2 beats g3, so the answer scores 2 of 3.
    expect(callsFor('attemptResult.create')[0].args.data.score.toString()).toBe(
      '2',
    );
  });

  it('carries no details, so exhaustion cannot leak which answers failed', () => {
    const error = new GradingUnavailableError(['q1', 'q2']);

    expect(error.statusCode).toBe(503);
    expect(error.code).toBe('GRADING_UNAVAILABLE');
    // Diagnostic only: the ids stay on the instance for the server log.
    expect(error.exhaustedQuestionIds).toEqual(['q1', 'q2']);
    // `error.middleware.js` copies an array-shaped `details` into `errors[]` in
    // the response body, so the contract is enforced by carrying none at all.
    expect(error.details).toBeNull();
  });

  it('promises nothing the transaction cannot keep', () => {
    const error = new GradingUnavailableError(['q1']);

    // The ratified wording (api_contracts.md § 6): nothing was scored, a retry
    // is possible but not guaranteed, and an edit can change the score.
    expect(error.message).toMatch(/nothing was scored/i);
    expect(error.message).toMatch(/not guaranteed/i);
    expect(error.message).toMatch(/changing an answer can change your score/i);
    // No score, partial total or per-question count in the message either.
    expect(error.message).not.toMatch(/\d+\s*(of|\/)\s*\d+/);
    expect(error.message).not.toMatch(/q1/);
  });
});

describe('submitAndGrade — the audit trail follows the commit', () => {
  it('logs ATTEMPT_GRADED once, after a successful commit', async () => {
    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
      actor: { userId: 'u1' },
    });

    expect(outcome.outcome).toBe('graded');
    expect(AuditService.log).toHaveBeenCalledTimes(1);

    const [entry] = AuditService.log.mock.calls[0];
    expect(entry).toMatchObject({ action: 'ATTEMPT_GRADED', userId: 'u1' });
    expect(entry.details).toMatchObject({
      attemptId: 'a1',
      score: '4',
      // The engine constant is numeric; the stored column is the string form.
      gradingEngineVersion: 1,
    });
  });

  it('logs nothing when the transaction is abandoned for exhaustion', async () => {
    state.attempt = attempt({
      assessmentVersion: denseVersion(),
      answers: DENSE_ANSWER,
    });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
        coverStateLimit: 1,
      }),
    ).rejects.toBeInstanceOf(GradingUnavailableError);

    // A rolled-back grading pass is not a graded attempt; the idempotent read
    // below must not resurrect an entry either.
    expect(AuditService.log).not.toHaveBeenCalled();
  });

  it('logs nothing on an idempotent re-submission', async () => {
    state.attempt = attempt({ status: 'GRADED' });
    state.existingResult = { id: 'result-1', score: new Decimal('4.00') };

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('already');
    expect(AuditService.log).not.toHaveBeenCalled();
  });
});

describe('submitAndGrade — guards', () => {
  it('answers the same 404 for a foreign attempt and a missing one', async () => {
    state.attempt = attempt({ studentProfileId: 'someone-else' });
    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    state.attempt = null;
    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('refuses a version that is not published', async () => {
    state.attempt = attempt({
      assessmentVersion: version({ publishedAt: null }),
    });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_VERSION_NOT_PUBLISHED' });
  });

  it('refuses a void attempt as not submittable, not as already graded', async () => {
    state.attempt = attempt({ status: 'VOID' });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_NOT_SUBMITTABLE' });
  });

  it('rejects an unusable identifier before touching the database', async () => {
    await expect(
      GradingService.submitAndGrade({
        attemptId: '',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_INVALID_INPUT' });

    expect(calls).toHaveLength(0);
  });
});

/**
 * The deadline window and on-demand finalization — BR-5.9, BR-5.17 and the § 5
 * state machine's `IN_PROGRESS → EXPIRED → GRADED`.
 *
 * The clock is injected everywhere here: `expiresAt` and `now` are both
 * arguments, so "one millisecond either side of the bound" is a real test and
 * not a race against the wall clock.
 */
describe('submitAndGrade — the deadline (BR-5.17)', () => {
  /** An attempt whose window closed `secondsAgo` seconds ago (negative = future). */
  function attemptExpiring({ secondsFromNow = 0, ...overrides } = {}) {
    return attempt({
      expiresAt: new Date(Date.now() + secondsFromNow * 1000),
      ...overrides,
    });
  }

  it('accepts a submission before the deadline', async () => {
    state.attempt = attemptExpiring({ secondsFromNow: 60 });

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('graded');
  });

  it('accepts a submission inside the 30-second grace', async () => {
    state.attempt = attemptExpiring({ secondsFromNow: -20 });

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('graded');
  });

  it('accepts a submission exactly at expiresAt + grace', async () => {
    // The bound is inclusive, and the clock is pinned so this is not a race.
    const expiresAt = new Date('2026-12-03T10:00:00.000Z');
    state.attempt = attempt({ expiresAt });

    const outcome = await GradingService.submitAndGrade({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
      now: new Date('2026-12-03T10:00:30.000Z'),
    });

    expect(outcome.outcome).toBe('graded');
  });

  it('refuses a submission one millisecond past the grace and finalizes first', async () => {
    const expiresAt = new Date('2026-12-03T10:00:00.000Z');
    state.attempt = attempt({ expiresAt });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
        now: new Date('2026-12-03T10:00:30.001Z'),
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_EXPIRED' });

    // The finalization committed before the refusal: the saved answers were
    // graded and a result exists.
    expect(callsFor('attemptResult.create')).toHaveLength(1);
    expect(callsFor('answerGrade.create').length).toBeGreaterThan(0);
  });

  it('never lets a client clock widen the window', async () => {
    // The only clock this service reads is the one it is given, and the route
    // never passes one — so a request cannot shorten the grace, and a client
    // cannot extend it by claiming an earlier time. Here: the attempt is well
    // past its window and a submission is refused whatever a client would say.
    state.attempt = attempt({
      expiresAt: new Date('2026-12-03T09:00:00.000Z'),
    });

    await expect(
      GradingService.submitAndGrade({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
        now: new Date('2026-12-03T12:00:00.000Z'),
      }),
    ).rejects.toMatchObject({ code: 'ATTEMPT_EXPIRED' });
  });
});

describe('finalizeExpiredAttempt — on demand, no sweeper', () => {
  const PAST = () => new Date(Date.now() - 60 * 60 * 1000);

  it('grades the saved answers and moves the attempt to GRADED', async () => {
    state.attempt = attempt({ expiresAt: PAST() });

    const outcome = await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('finalized');

    // Every saved answer was graded (one row) and one result was created.
    expect(callsFor('answerGrade.create')).toHaveLength(1);
    const result = callsFor('attemptResult.create')[0].args.data;
    expect(result.score.toString()).toBe('4');
    // Never published by finalization: releasing it stays § 7's decision.
    expect(result.publishedAt).toBeNull();

    // The two documented transitions, in order.
    const updates = callsFor('attempt.updateMany').map((call) => call.args);
    expect(updates[0].data.status).toBe('EXPIRED');
    expect(updates[1].data.status).toBe('GRADED');
    // The student never submitted, so the row must not pretend they did.
    expect(updates[1].data.submittedAt).toBeUndefined();
  });

  it('takes the row lock before reading, so it cannot race a save', async () => {
    state.attempt = attempt({ expiresAt: PAST() });

    await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(callsFor('attempt.lock')).toHaveLength(1);
  });

  it('does nothing while the attempt is still inside its window', async () => {
    state.attempt = attempt({ expiresAt: new Date(Date.now() + 60 * 1000) });

    const outcome = await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('not-due');
    expect(callsFor('answerGrade.create')).toHaveLength(0);
    expect(callsFor('attemptResult.create')).toHaveLength(0);
    expect(callsFor('attempt.updateMany')).toHaveLength(0);
    expect(AuditService.log).not.toHaveBeenCalled();
  });

  it('does nothing at exactly expiresAt + grace', async () => {
    state.attempt = attempt({
      expiresAt: new Date('2026-12-03T10:00:00.000Z'),
    });

    const outcome = await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
      now: new Date('2026-12-03T10:00:30.000Z'),
    });

    expect(outcome.outcome).toBe('not-due');
  });

  it('is idempotent: a repeat adds no ledger row, no revision and no audit', async () => {
    state.attempt = attempt({ expiresAt: PAST() });

    await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    const afterFirst = {
      grades: callsFor('answerGrade.create').length,
      results: callsFor('attemptResult.create').length,
      updates: callsFor('attempt.updateMany').length,
      audits: AuditService.log.mock.calls.length,
    };

    // The row is now GRADED with its result, exactly as the transaction left it.
    state.attempt = attempt({ status: 'GRADED', expiresAt: PAST() });
    state.existingResult = { id: 'result-1', score: new Decimal('4.00') };

    const second = await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(second.outcome).toBe('already');
    expect(callsFor('answerGrade.create')).toHaveLength(afterFirst.grades);
    expect(callsFor('attemptResult.create')).toHaveLength(afterFirst.results);
    expect(callsFor('attempt.updateMany')).toHaveLength(afterFirst.updates);
    expect(AuditService.log.mock.calls).toHaveLength(afterFirst.audits);
  });

  it('audits once, after the commit, and marks the grading as a finalization', async () => {
    state.attempt = attempt({ expiresAt: PAST() });

    await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
      actor: { userId: 'u1' },
    });

    expect(AuditService.log).toHaveBeenCalledTimes(1);
    const [entry] = AuditService.log.mock.calls[0];
    expect(entry).toMatchObject({ action: 'ATTEMPT_GRADED', userId: 'u1' });
    expect(entry.details).toMatchObject({
      attemptId: 'a1',
      score: '4',
      finalized: true,
    });
  });

  it('writes nothing and audits nothing when finalization is aborted', async () => {
    // An undecidable answer aborts the transaction; the attempt must not be left
    // half-finalized, and no audit row may survive.
    state.attempt = attempt({
      expiresAt: PAST(),
      assessmentVersion: denseVersion(),
      answers: DENSE_ANSWER,
    });

    await expect(
      GradingService.finalizeExpiredAttempt({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
        coverStateLimit: 1,
      }),
    ).rejects.toBeInstanceOf(GradingUnavailableError);

    expect(callsFor('attemptResult.create')).toHaveLength(0);
    expect(AuditService.log).not.toHaveBeenCalled();
  });

  it("refuses another student's attempt with the same 404 submit uses", async () => {
    state.attempt = attempt({
      expiresAt: PAST(),
      studentProfileId: 'someone-else',
    });

    await expect(
      GradingService.finalizeExpiredAttempt({
        attemptId: 'a1',
        studentProfileId: 'sp-1',
      }),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect(callsFor('attempt.updateMany')).toHaveLength(0);
  });

  it('leaves an attempt it does not own alone', async () => {
    // Only `IN_PROGRESS` is this method's business; anything else is another
    // path's state and is reported, not repaired.
    state.attempt = attempt({ status: 'VOID', expiresAt: PAST() });

    const outcome = await GradingService.finalizeExpiredAttempt({
      attemptId: 'a1',
      studentProfileId: 'sp-1',
    });

    expect(outcome.outcome).toBe('not-applicable');
    expect(callsFor('attempt.updateMany')).toHaveLength(0);
    expect(AuditService.log).not.toHaveBeenCalled();
  });
});
