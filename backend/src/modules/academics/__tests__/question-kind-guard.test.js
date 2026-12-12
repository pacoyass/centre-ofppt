import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Creating a question is refused on a practical assessment.
 *
 * ## Why this suite exists
 *
 * The wizard hides the question editor for a practical assessment, but that is a property
 * of one client. `POST /assessments/:id/questions` is reachable directly, so until this
 * guard existed a practical assessment could be given questions by anyone who sent the
 * request — which is the gap the guard closes.
 *
 * ## What is asserted, and what is not
 *
 * The assertions are about the statements the service issues, so the suite mocks `prisma`
 * at the module boundary and never opens a connection. The domain is not mocked: the
 * refusal is the real `ConflictError` with the real code, and the success path runs the
 * real transaction body.
 *
 * The legacy case carries the most weight. An assessment written before the kind column
 * existed has `null`, and `null` is **allowed** — refusing would be assuming it is
 * practical, which is exactly the guess the column exists to replace.
 */

const db = vi.hoisted(() => {
  const calls = [];
  const state = {
    assessment: null,
    nextPosition: 1,
  };

  const record = (model, op, result) => (args) => {
    calls.push({ model, op, args });
    return Promise.resolve(
      typeof result === 'function' ? result(args) : result,
    );
  };

  return {
    calls,
    state,
    reset() {
      calls.length = 0;
      state.assessment = null;
      state.nextPosition = 1;
    },
    build() {
      const delegate = (model, overrides = {}) => ({
        create: record(model, 'create', (args) => ({
          id: `${model}-1`,
          ...args.data,
        })),
        createMany: record(model, 'createMany', { count: 0 }),
        count: record(model, 'count', 0),
        aggregate: record(model, 'aggregate', { _sum: { points: 0 } }),
        findFirst: record(model, 'findFirst', () => null),
        update: record(model, 'update', {}),
        ...overrides,
      });

      const tx = {
        assessment: delegate('Assessment', {
          findFirst: record('Assessment', 'findFirst', () => state.assessment),
        }),
        question: delegate('Question', {
          count: record('Question', 'count', () => state.nextPosition - 1),
          // A write path returns one row, so this answers nothing while the guard is
          // refusing, and nothing on the success path either. It is here so the
          // transaction body can finish.
          findMany: record('Question', 'findMany', () => []),
        }),
        questionOption: delegate('QuestionOption'),
        acceptedAnswer: delegate('AcceptedAnswer'),
        assessmentVersion: delegate('AssessmentVersion'),
      };

      return {
        $transaction: vi.fn((fn) => fn(tx)),
        assessment: tx.assessment,
        question: tx.question,
      };
    },
  };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: db.build() }));

vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditService: { log: vi.fn(async () => {}) },
  AuditAction: { QUESTION_CREATED: 'QUESTION_CREATED' },
}));

const { QuestionService } = await import('../services/question.service.js');

/** The row `loadDraftVersion` reads, with the kind under test. */
const draftAssessment = (kind) => ({
  id: 'assessment-1',
  status: 'DRAFT',
  kind,
  versions: [{ id: 'version-1' }],
});

const QUESTION = {
  type: 'SINGLE_CHOICE',
  prompt: 'Quel protocole ?',
  points: 2,
  gradingConfig: {},
};

const create = () =>
  QuestionService.createQuestion({
    teacherId: 'teacher-1',
    assessmentId: 'assessment-1',
    data: QUESTION,
  });

beforeEach(() => {
  db.reset();
  vi.clearAllMocks();
});

describe('a practical assessment refuses questions', () => {
  it('answers a conflict, not a validation failure', async () => {
    db.state.assessment = draftAssessment('PRACTICAL');

    await expect(create()).rejects.toMatchObject({
      statusCode: 409,
      code: 'ASSESSMENT_KIND_MISMATCH',
    });
  });

  it('says which kind it is, so the message is actionable', async () => {
    db.state.assessment = draftAssessment('PRACTICAL');

    await expect(create()).rejects.toThrow(/practical assessment/);
  });

  it('writes nothing at all', async () => {
    db.state.assessment = draftAssessment('PRACTICAL');

    await expect(create()).rejects.toThrow();

    // Not merely "no question": no options, no accepted answers, and no recomputed
    // total. The guard runs before the first write inside the transaction for this
    // reason.
    const writes = db.calls.filter((call) =>
      ['create', 'createMany', 'update'].includes(call.op),
    );
    expect(writes).toEqual([]);
  });

  it('refuses before it even looks for the next position', async () => {
    db.state.assessment = draftAssessment('PRACTICAL');

    await expect(create()).rejects.toThrow();

    // `nextPosition` reads `Question.findFirst`. Asserting on the absence of *any* question
    // delegate call is the statement that holds: the guard sits directly after the
    // assessment read, so the refused path does no work it did not need to do.
    // (An earlier version of this test asserted on `count`, which `nextPosition` never
    // calls — it would have passed even with the guard moved below the read.)
    const questionCalls = db.calls.filter((call) => call.model === 'Question');
    expect(questionCalls).toEqual([]);
  });
});

describe('a theoretical assessment accepts questions', () => {
  it('creates the question, as it always did', async () => {
    db.state.assessment = draftAssessment('THEORETICAL');

    await expect(create()).resolves.toBeDefined();
  });

  it('writes the question itself', async () => {
    db.state.assessment = draftAssessment('THEORETICAL');

    await create();

    const insert = db.calls.find(
      (call) => call.model === 'Question' && call.op === 'create',
    );
    expect(insert).toBeDefined();
    expect(insert.args.data).toMatchObject({
      versionId: 'version-1',
      type: 'SINGLE_CHOICE',
      prompt: 'Quel protocole ?',
      points: 2,
    });
  });

  it('still recomputes the version total', async () => {
    db.state.assessment = draftAssessment('THEORETICAL');

    await create();

    // The total and the questions commit together; a page that renders one without the
    // other is impossible.
    expect(
      db.calls.some(
        (call) => call.model === 'AssessmentVersion' && call.op === 'update',
      ),
    ).toBe(true);
  });
});

describe('a legacy assessment with no kind is accepted', () => {
  /**
   * The policy, stated once: `null` means the question has not been answered, so neither
   * guard can know the assessment is the other kind, and refusing would be the guess the
   * column exists to replace. The frontend asks its teacher before it shows either editor;
   * the backend does not invent an answer in the meantime.
   */
  it('accepts a question when the kind was never recorded', async () => {
    db.state.assessment = draftAssessment(null);

    await expect(create()).resolves.toBeDefined();
  });

  it('accepts it when the column is absent from the row entirely', async () => {
    // A row read before the column existed, or a select that does not project it: both
    // answer `undefined`, and both mean "not answered".
    db.state.assessment = {
      id: 'assessment-1',
      status: 'DRAFT',
      versions: [{ id: 'version-1' }],
    };

    await expect(create()).resolves.toBeDefined();
  });

  it('does not convert the kind while it is there', async () => {
    db.state.assessment = draftAssessment(null);

    await create();

    // Creating a question must not answer the kind question by implication — otherwise a
    // legacy practical assessment would silently become theoretical.
    const assessmentWrites = db.calls.filter(
      (call) => call.model === 'Assessment' && call.op !== 'findFirst',
    );
    expect(assessmentWrites).toEqual([]);
  });
});

describe('ownership and the draft rule still come first', () => {
  it('answers not-found for an assessment the teacher does not own', async () => {
    // `loadDraftVersion` scopes by teacherId, so a missing row and a foreign one answer
    // the same 404 — the leak-free shape every academic module here uses.
    db.state.assessment = null;

    await expect(create()).rejects.toMatchObject({ statusCode: 404 });
  });

  it('answers not-found rather than disclosing the kind of a foreign row', async () => {
    // The kind is never read for a row the caller does not own, so it cannot leak.
    db.state.assessment = null;

    await expect(create()).rejects.not.toMatchObject({
      code: 'ASSESSMENT_KIND_MISMATCH',
    });
  });

  it('still refuses a published assessment', async () => {
    db.state.assessment = {
      ...draftAssessment('THEORETICAL'),
      status: 'PUBLISHED',
    };

    await expect(create()).rejects.toMatchObject({
      code: 'ASSESSMENT_NOT_DRAFT',
    });
  });
});
