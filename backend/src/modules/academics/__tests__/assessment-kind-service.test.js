import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The kind's write path: set once, refused after.
 *
 * The property under test is the refusal. Every assessment written before the kind column
 * existed has none, and the editor lets its teacher answer once — but a **second** answer
 * would be a conversion, and converting has to decide what becomes of the records the new
 * kind forbids. Questions on one side, a Packet Tracer configuration on the other. The
 * service refuses rather than guessing, and refuses as a named `409` so the editor can
 * explain it.
 *
 * The compare-and-swap is the other half: two answers arriving together must produce one
 * winner and one `0`, not two successes with the second overwriting the first.
 *
 * `prisma` is a hand-rolled double. This suite asserts which statements the service issues,
 * so it must not open a connection.
 */

const db = vi.hoisted(() => {
  const calls = [];
  return {
    calls,
    reset() {
      calls.length = 0;
    },
    make(behaviour = {}) {
      const answer = (model, op) => behaviour[`${model}.${op}`];

      const delegate = (model) => ({
        findFirst: async (args) => {
          calls.push({ model, op: 'findFirst', args });
          return answer(model, 'findFirst') ?? null;
        },
        findMany: async (args) => {
          calls.push({ model, op: 'findMany', args });
          return answer(model, 'findMany') ?? [];
        },
        update: async (args) => {
          calls.push({ model, op: 'update', args });
          return answer(model, 'update') ?? {};
        },
        updateMany: async (args) => {
          calls.push({ model, op: 'updateMany', args });
          return answer(model, 'updateMany') ?? { count: 0 };
        },
      });

      const tx = {
        assessment: delegate('Assessment'),
        assessmentVersion: delegate('AssessmentVersion'),
        /**
         * The locked read of the version's Packet Tracer template.
         *
         * `assertNoPacketTracerTemplate` issues one raw statement — `SELECT … FOR UPDATE`
         * — following `lockAttempt` in `appeals.service.js`. The double answers it from
         * `assessmentVersion.queryRaw` so a test can put a template in the row the lock
         * returns, which is what the guard actually reads.
         */
        $queryRaw: async (...args) => {
          calls.push({ model: 'AssessmentVersion', op: '$queryRaw', args });
          return answer('AssessmentVersion', '$queryRaw') ?? [];
        },
      };

      return {
        client: {
          assessment: delegate('Assessment'),
          assessmentVersion: delegate('AssessmentVersion'),
          $transaction: async (fn) => {
            calls.push({ model: '$transaction', op: 'callback', args: {} });
            return fn(tx);
          },
        },
      };
    },
  };
});

let active;

vi.mock('../../../core/config/prisma.js', () => ({
  default: new Proxy(
    {},
    {
      get: (_target, prop) => active.client[prop],
    },
  ),
}));

vi.mock('../../../core/utils/audit.service.js', () => ({
  AuditService: { log: vi.fn(async () => {}) },
  AuditAction: { ASSESSMENT_UPDATED: 'ASSESSMENT_UPDATED' },
}));

const { AssessmentService } = await import('../services/assessment.service.js');

const ownedAssessment = (kind) => ({
  id: 'assessment-1',
  type: 'EXERCISE',
  kind,
  status: 'DRAFT',
  archivedAt: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  versions: [{ id: 'version-1', title: 'TP MQTT' }],
});

function setUp(behaviour = {}) {
  active = db.make(behaviour);
  db.reset();
  vi.clearAllMocks();
  return active;
}

beforeEach(() => {
  setUp();
});

describe('an unanswered kind is answered', () => {
  it('writes it when the assessment has none', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(null),
      'Assessment.updateMany': { count: 1 },
    });

    await AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { kind: 'THEORETICAL' },
    });

    const swap = db.calls.find((call) => call.op === 'updateMany');
    expect(swap.args.data).toEqual({ kind: 'THEORETICAL' });
  });

  it('answers against the null it read, not against the id alone', async () => {
    // The predicate is what makes this a compare-and-swap: without `kind: null` two
    // concurrent answers would both match and both report success.
    setUp({
      'Assessment.findFirst': ownedAssessment(null),
      'Assessment.updateMany': { count: 1 },
    });

    await AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { kind: 'PRACTICAL' },
    });

    const swap = db.calls.find((call) => call.op === 'updateMany');
    expect(swap.args.where).toEqual({
      id: 'assessment-1',
      teacherId: 'teacher-1',
      kind: null,
    });
  });

  it('does the version patch and the kind answer in one transaction', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(null),
      'Assessment.updateMany': { count: 1 },
    });

    await AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { kind: 'THEORETICAL', title: 'Renommé' },
    });

    // A failure between them would leave a save that half happened.
    const transactions = db.calls.filter(
      (call) => call.model === '$transaction',
    );
    expect(transactions).toHaveLength(1);

    const versionWrite = db.calls.find(
      (call) => call.model === 'AssessmentVersion' && call.op === 'update',
    );
    expect(versionWrite.args.data).toEqual({ title: 'Renommé' });
  });

  it('omits the kind from the version patch, because it is not a version field', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(null),
      'Assessment.updateMany': { count: 1 },
    });

    await AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { kind: 'PRACTICAL' },
    });

    const versionWrite = db.calls.find(
      (call) => call.model === 'AssessmentVersion' && call.op === 'update',
    );
    expect(versionWrite.args.data).not.toHaveProperty('kind');
  });
});

describe('an answered kind is not changed', () => {
  it('refuses a second answer with a named conflict', async () => {
    setUp({ 'Assessment.findFirst': ownedAssessment('THEORETICAL') });

    await expect(
      AssessmentService.updateAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        data: { kind: 'PRACTICAL' },
      }),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_KIND_IMMUTABLE' });
  });

  it('writes nothing when it refuses', async () => {
    setUp({ 'Assessment.findFirst': ownedAssessment('THEORETICAL') });

    await expect(
      AssessmentService.updateAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        data: { kind: 'PRACTICAL', title: 'Renommé' },
      }),
    ).rejects.toThrow();

    // The version patch is inside the same transaction, so the refusal rolls it back
    // rather than leaving a renamed assessment whose kind the teacher believes changed.
    expect(db.calls.filter((call) => call.op === 'updateMany')).toEqual([]);
  });

  it('refuses when another answer won the race', async () => {
    // The read saw `null`, but the compare-and-swap matched no row: someone else answered
    // first. Both must not report success.
    setUp({
      'Assessment.findFirst': ownedAssessment(null),
      'Assessment.updateMany': { count: 0 },
    });

    await expect(
      AssessmentService.updateAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        data: { kind: 'PRACTICAL' },
      }),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_KIND_IMMUTABLE' });
  });
});

describe('a save that does not mention the kind', () => {
  it('leaves the kind alone and does not open a swap', async () => {
    setUp({ 'Assessment.findFirst': ownedAssessment('PRACTICAL') });

    await AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { title: 'Renommé' },
    });

    // `undefined` means "not supplied", so an ordinary edit cannot accidentally answer —
    // or refuse — the kind question.
    expect(db.calls.filter((call) => call.op === 'updateMany')).toEqual([]);
  });

  it('still works on a row whose kind was never answered', async () => {
    setUp({ 'Assessment.findFirst': ownedAssessment(null) });

    await expect(
      AssessmentService.updateAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        data: { title: 'Renommé' },
      }),
    ).resolves.toBeDefined();
  });
});

/**
 * Answering a legacy assessment "theoretical" while it holds a Packet Tracer template.
 *
 * ## The state this closes
 *
 * `kind = NULL` means "not answered", and both existing guards read it that way on purpose:
 * a legacy assessment may legitimately be given a template, and may legitimately be given
 * questions, because neither guard can know which kind it is. The gap was that the answer
 * itself could contradict what the assessment already held — a teacher could configure
 * Packet Tracer on a legacy row and then answer "theoretical", leaving a theoretical
 * assessment carrying a Packet Tracer configuration. Neither of the other two guards can
 * see that state, because the answer is what creates it.
 *
 * ## What each assertion is standing on
 *
 * The template is read from the row under `SELECT … FOR UPDATE`, so every fixture below
 * answers `AssessmentVersion.$queryRaw` — the persisted value — and never a request field.
 * The update schema does not carry `packetTracerTemplateId` at all, so a body could not
 * smuggle one in even if a test tried.
 */
describe('answering "theoretical" while a template is stored', () => {
  const TEMPLATE_ROW = [{ template_id: 'template-1' }];
  const NO_TEMPLATE_ROW = [{ template_id: null }];

  /** A legacy assessment with a template on its draft version, and nothing else set. */
  const legacy = (template) => ({
    'Assessment.findFirst': ownedAssessment(null),
    'AssessmentVersion.$queryRaw': template ? TEMPLATE_ROW : NO_TEMPLATE_ROW,
    // The compare-and-swap winning, which is what an accepted answer looks like.
    'Assessment.updateMany': { count: 1 },
  });

  const answer = (kind, extra = {}) =>
    AssessmentService.updateAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      data: { kind, ...extra },
    });

  describe('the required table', () => {
    it('NULL + template + THEORETICAL is refused', async () => {
      setUp(legacy(true));

      await expect(answer('THEORETICAL')).rejects.toMatchObject({
        statusCode: 409,
        code: 'ASSESSMENT_KIND_MISMATCH',
      });
    });

    it('NULL + no template + THEORETICAL is allowed', async () => {
      setUp(legacy(false));

      await expect(answer('THEORETICAL')).resolves.toBeDefined();
    });

    it('NULL + template + PRACTICAL is allowed', async () => {
      // Answering "practical" is the direction that agrees with the stored template, so it
      // is not refused — and the template is left exactly as it was.
      setUp(legacy(true));

      await expect(answer('PRACTICAL')).resolves.toBeDefined();
    });

    it('NULL + no template + PRACTICAL is allowed', async () => {
      setUp(legacy(false));

      await expect(answer('PRACTICAL')).resolves.toBeDefined();
    });

    it('THEORETICAL + no template + its own kind is allowed', async () => {
      // The template is only consulted for a switch to theoretical; an assessment that is
      // already theoretical and consistent is untouched.
      setUp({
        'Assessment.findFirst': ownedAssessment('THEORETICAL'),
        'AssessmentVersion.$queryRaw': NO_TEMPLATE_ROW,
      });

      await expect(
        AssessmentService.updateAssessment({
          teacherId: 'teacher-1',
          assessmentId: 'assessment-1',
          data: { title: 'Renommé' },
        }),
      ).resolves.toBeDefined();
    });

    it('PRACTICAL + template + its own kind is allowed', async () => {
      setUp({
        'Assessment.findFirst': ownedAssessment('PRACTICAL'),
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await expect(
        AssessmentService.updateAssessment({
          teacherId: 'teacher-1',
          assessmentId: 'assessment-1',
          data: { title: 'Renommé' },
        }),
      ).resolves.toBeDefined();
    });
  });

  describe('a refused answer writes nothing', () => {
    it('issues no version patch and no kind write', async () => {
      setUp(legacy(true));

      await expect(
        answer('THEORETICAL', { title: 'Renommé' }),
      ).rejects.toThrow();

      // Both checks run before the patch, so a refusal does not even issue the statement
      // it would have had to roll back. The `$queryRaw` call is the guard's own locked
      // read and is excluded: it is the check, not a write.
      const versionWrites = db.calls.filter(
        (call) => call.model === 'AssessmentVersion' && call.op !== '$queryRaw',
      );
      expect(versionWrites).toEqual([]);
      expect(db.calls.filter((call) => call.op === 'updateMany')).toEqual([]);
    });

    it('does not clear the template', async () => {
      setUp(legacy(true));

      await expect(answer('THEORETICAL')).rejects.toThrow();

      // The row is read for the check and never written to. Clearing it here would answer
      // the teacher's question for them by deleting work.
      expect(
        db.calls.some(
          (call) =>
            call.op === 'update' &&
            'packetTracerTemplateId' in (call.args?.data ?? {}),
        ),
      ).toBe(false);
    });

    it('does not set the kind', async () => {
      setUp(legacy(true));

      await expect(answer('THEORETICAL')).rejects.toThrow();

      expect(
        db.calls.some(
          (call) => call.op === 'update' || call.op === 'updateMany',
        ),
      ).toBe(false);
    });
  });

  describe('how the template is read', () => {
    it('reads the persisted row with a lock', async () => {
      setUp(legacy(true));

      await expect(answer('THEORETICAL')).rejects.toThrow();

      // The template comes from `assessment_versions`, under the same `FOR UPDATE` the
      // appeal and grading services use — not from the request and not from the read that
      // opened this call. The SQL text is asserted, because a read *without* the lock is
      // the thing this is here to rule out: a plain read would miss a template whose write
      // is still uncommitted.
      const locked = db.calls.filter((call) => call.op === '$queryRaw');
      expect(locked).toHaveLength(1);

      const sql = locked[0].args[0].join('?');
      expect(sql).toMatch(/assessment_versions/);
      expect(sql).toMatch(/FOR UPDATE/);
      expect(sql).toMatch(/packetTracerTemplateId/);
    });

    it('does not read it at all when the answer is practical', async () => {
      setUp(legacy(true));

      await answer('PRACTICAL');

      // The direction that agrees with the stored template needs no check.
      expect(db.calls.filter((call) => call.op === '$queryRaw')).toEqual([]);
    });

    it('does not read it when the update does not mention the kind', async () => {
      setUp({
        'Assessment.findFirst': ownedAssessment('PRACTICAL'),
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await AssessmentService.updateAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
        data: { title: 'Renommé' },
      });

      expect(db.calls.filter((call) => call.op === '$queryRaw')).toEqual([]);
    });

    it('treats a row that has no version as nothing to check', async () => {
      // `loadOwned` cannot return an assessment without a version for a row this module
      // created, so the empty answer is the degenerate case: no template to find.
      setUp({
        'Assessment.findFirst': ownedAssessment(null),
        'AssessmentVersion.$queryRaw': [],
        'Assessment.updateMany': { count: 1 },
      });

      await expect(answer('THEORETICAL')).resolves.toBeDefined();
    });
  });

  describe('the existing precedence is unchanged', () => {
    it('answers IMMUTABLE before it ever looks at the template', async () => {
      // "Already answered" is a property of the assessment and is independent of what its
      // version holds, so an assessment with a kind must answer IMMUTABLE whether or not a
      // template is present.
      setUp({
        'Assessment.findFirst': ownedAssessment('PRACTICAL'),
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await expect(answer('THEORETICAL')).rejects.toMatchObject({
        code: 'ASSESSMENT_KIND_IMMUTABLE',
      });
      expect(db.calls.filter((call) => call.op === '$queryRaw')).toEqual([]);
    });

    it('answers not-found before the template is read', async () => {
      setUp({
        'Assessment.findFirst': null,
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await expect(answer('THEORETICAL')).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(db.calls.filter((call) => call.op === '$queryRaw')).toEqual([]);
    });

    it('answers not-draft before the template is read', async () => {
      setUp({
        'Assessment.findFirst': {
          ...ownedAssessment(null),
          status: 'PUBLISHED',
        },
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await expect(answer('THEORETICAL')).rejects.toMatchObject({
        code: 'ASSESSMENT_NOT_DRAFT',
      });
      expect(db.calls.filter((call) => call.op === '$queryRaw')).toEqual([]);
    });

    it('still refuses a second answer when a template is present', async () => {
      // The compare-and-swap is untouched: this is the same refusal as before, reached
      // without the new check having run.
      setUp({
        'Assessment.findFirst': ownedAssessment('THEORETICAL'),
        'AssessmentVersion.$queryRaw': TEMPLATE_ROW,
      });

      await expect(answer('PRACTICAL')).rejects.toMatchObject({
        code: 'ASSESSMENT_KIND_IMMUTABLE',
      });
    });

    it('still refuses when another answer won the race', async () => {
      // The read saw `null`, but the compare-and-swap matched no row. Both must not report
      // success.
      setUp({ ...legacy(false), 'Assessment.updateMany': { count: 0 } });

      await expect(answer('THEORETICAL')).rejects.toMatchObject({
        code: 'ASSESSMENT_KIND_IMMUTABLE',
      });
    });
  });
});
