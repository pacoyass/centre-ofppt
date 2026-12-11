import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Permanent deletion of an assessment.
 *
 * The safety property is the whole point of this method, so the first group is about what
 * it **refuses**. The schema already blocks those deletions with `Restrict` foreign keys;
 * what these tests pin is that the refusal arrives as a structured `409` naming the
 * reason, before anything is written, rather than as a foreign-key error that the driver
 * turns into a `500` — and that the destructive path removes every version, in an order
 * the foreign keys accept, inside one transaction.
 *
 * `prisma` is a hand-rolled double rather than a database: this suite must not open a
 * connection, and the assertions are about which statements the service issues.
 */

const db = vi.hoisted(() => {
  const calls = [];
  const record = (model, op, args) => {
    calls.push({ model, op, args });
  };

  return {
    calls,
    record,
    reset() {
      calls.length = 0;
    },
    /** Records every statement and returns whatever the case configured. */
    make(behaviour = {}) {
      const answer = (model, op) => {
        const key = `${model}.${op}`;
        if (Object.hasOwn(behaviour, key)) return behaviour[key];
        return undefined;
      };

      const delegate = (model) => ({
        findFirst: async (args) => {
          record(model, 'findFirst', args);
          return answer(model, 'findFirst') ?? null;
        },
        findMany: async (args) => {
          record(model, 'findMany', args);
          return answer(model, 'findMany') ?? [];
        },
        count: async (args) => {
          record(model, 'count', args);
          return answer(model, 'count') ?? 0;
        },
        deleteMany: async (args) => {
          record(model, 'deleteMany', args);
          return answer(model, 'deleteMany') ?? { count: 0 };
        },
        delete: async (args) => {
          record(model, 'delete', args);
          return answer(model, 'delete') ?? {};
        },
      });

      const tx = {
        packetTracerViewer: delegate('PacketTracerViewer'),
        packetTracerArtifact: delegate('PacketTracerArtifact'),
        assessmentVersion: delegate('AssessmentVersion'),
        assessment: delegate('Assessment'),
      };

      const client = {
        assessment: delegate('Assessment'),
        assessmentVersion: delegate('AssessmentVersion'),
        attempt: delegate('Attempt'),
        attemptResult: delegate('AttemptResult'),
        gradeHistory: delegate('GradeHistory'),
        // Called with a callback, which is the only form the service uses.
        $transaction: async (fn) => {
          record('$transaction', 'callback', {});
          return fn(tx);
        },
      };

      return { client, tx, delegate };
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
  AuditAction: { ASSESSMENT_DELETED: 'ASSESSMENT_DELETED' },
}));

const { AssessmentService } = await import('../services/assessment.service.js');
const { AuditService } = await import('../../../core/utils/audit.service.js');

/** The row shape `loadOwned` expects, with only the fields this method reads. */
const ownedAssessment = (
  versions = [{ id: 'version-1', title: 'reseaux-control1' }],
) => ({
  id: 'assessment-1',
  type: 'EXERCISE',
  status: 'DRAFT',
  archivedAt: null,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  versions,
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

describe('it refuses to destroy academic history', () => {
  it('rejects with a named conflict when a student has attempted it', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
      'Attempt.count': 3,
    });

    await expect(
      AssessmentService.deleteAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
      }),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_HAS_HISTORY' });
  });

  it('writes nothing when it refuses', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
      'Attempt.count': 1,
    });

    await expect(
      AssessmentService.deleteAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
      }),
    ).rejects.toThrow();

    // The check runs before the transaction, so a refused delete cannot have removed a
    // row it was meant to protect.
    const writes = db.calls.filter((call) =>
      ['deleteMany', 'delete', 'callback'].includes(call.op),
    );
    expect(writes).toEqual([]);
    expect(AuditService.log).not.toHaveBeenCalled();
  });

  it('counts results and grade history too, not only attempts', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
      'AttemptResult.count': 2,
    });

    await expect(
      AssessmentService.deleteAssessment({
        teacherId: 'teacher-1',
        assessmentId: 'assessment-1',
      }),
    ).rejects.toMatchObject({ code: 'ASSESSMENT_HAS_HISTORY' });
  });

  it("answers not-found for another teacher's assessment", async () => {
    // `loadOwned` scopes by teacherId, so a missing row and a foreign one are the same
    // answer — the leak-free shape every other write on this resource uses. The refusal
    // is a 404, not a 403: telling a teacher that someone else's assessment exists is the
    // leak that shape avoids.
    setUp({ 'Assessment.findFirst': null });

    await expect(
      AssessmentService.deleteAssessment({
        teacherId: 'teacher-2',
        assessmentId: 'assessment-1',
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('the destructive path', () => {
  it('removes the restrict-referencing children before the version', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
    });

    await AssessmentService.deleteAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
    });

    const order = db.calls
      .filter((call) => call.op === 'deleteMany' || call.op === 'delete')
      .map((call) => `${call.model}.${call.op}`);

    // PacketTracerViewer and PacketTracerArtifact are `Restrict` into the version, so the
    // version cannot go first; the assessment is `Restrict` from every version, so it goes
    // last.
    expect(order).toEqual([
      'PacketTracerViewer.deleteMany',
      'PacketTracerArtifact.deleteMany',
      'AssessmentVersion.deleteMany',
      'Assessment.delete',
    ]);
  });

  it('removes every version, not only the latest', async () => {
    // `loadOwned` reads one version — the latest — and a republished assessment has more.
    // Deleting only that one would leave the assessment unremovable and the transaction
    // failing on a row nothing was looking at.
    setUp({
      'Assessment.findFirst': ownedAssessment([
        { id: 'version-2', title: 'second' },
      ]),
      'AssessmentVersion.findMany': [{ id: 'version-2' }, { id: 'version-1' }],
    });

    await AssessmentService.deleteAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
    });

    const versionDelete = db.calls.find(
      (call) => call.model === 'AssessmentVersion' && call.op === 'deleteMany',
    );
    expect(versionDelete.args.where).toEqual({
      id: { in: ['version-2', 'version-1'] },
    });

    // And the children are scoped to the same set.
    const viewerDelete = db.calls.find(
      (call) => call.model === 'PacketTracerViewer' && call.op === 'deleteMany',
    );
    expect(viewerDelete.args.where).toEqual({
      versionId: { in: ['version-2', 'version-1'] },
    });
  });

  it('does the whole removal in one transaction', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
    });

    await AssessmentService.deleteAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
    });

    // A version removed without its assessment, or the reverse, is a row nobody can reach
    // and nobody can fix.
    expect(
      db.calls.filter((call) => call.model === '$transaction'),
    ).toHaveLength(1);
  });

  it('reports what it removed and audits it after the commit', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
    });

    const result = await AssessmentService.deleteAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
      actor: { ipAddress: '127.0.0.1', userAgent: 'vitest' },
    });

    expect(result).toEqual({
      id: 'assessment-1',
      title: 'reseaux-control1',
      versionsRemoved: 1,
    });

    // The title travels with the audit entry because the row that held it is gone.
    expect(AuditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'teacher-1',
        action: 'ASSESSMENT_DELETED',
        details: {
          assessmentId: 'assessment-1',
          title: 'reseaux-control1',
          versionsRemoved: 1,
        },
      }),
    );
  });

  it('never touches the artifact store', async () => {
    setUp({
      'Assessment.findFirst': ownedAssessment(),
      'AssessmentVersion.findMany': [{ id: 'version-1' }],
    });

    await AssessmentService.deleteAssessment({
      teacherId: 'teacher-1',
      assessmentId: 'assessment-1',
    });

    // The `.pka` is content-addressed and may be shared with other assessments and with
    // the template it came from. Only the referencing rows go.
    const deleted = db.calls.filter(
      (call) => call.op === 'deleteMany' || call.op === 'delete',
    );
    expect(
      deleted.every(
        (call) =>
          !['storageKey', 'sha256'].some(
            (key) => key in (call.args?.where ?? {}),
          ),
      ),
    ).toBe(true);
  });
});
