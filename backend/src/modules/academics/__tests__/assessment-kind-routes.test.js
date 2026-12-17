import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The kind guard, proved through the real HTTP chain.
 *
 * ## Why a route test on top of the service tests
 *
 * The service suites prove the refusal is raised, and with which code. What they cannot
 * prove is the thing the requirement actually states — that a teacher receives **HTTP 409**
 * with that code in the body. That is the `AppError` → response mapping, a shared path this
 * guard does not own, and the only honest way to claim the status is to send a request
 * through it.
 *
 * ## What is real and what is stubbed
 *
 * Real: the routers, the controllers, the validation middleware, the permission gate, the
 * `AppError` → response mapping and the error handler.
 *
 * Stubbed: `authenticate` only, because identity is the one thing a test cannot obtain
 * honestly — a real session needs a PASETO token plus a refresh row plus role assignments.
 * Stubbing it is what lets the real `requirePermission` gate run instead of a fake one.
 * Prisma is faked so nothing touches a database, and the logger is faked because importing
 * it builds real file transports at module load.
 */

const mocks = vi.hoisted(() => {
  const writes = [];
  const state = {
    /** Whatever `assessment.findFirst` should answer. */
    assessment: null,
    /** Whatever `assessmentVersion.findFirst` should answer. */
    version: null,
    user: undefined,
    /** Whatever the locked template read should answer. */
    templateRows: [],
  };

  const model = (name) => ({
    findFirst: vi.fn(async () => null),
    findUnique: vi.fn(async () => null),
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    create: vi.fn(async (args) => {
      writes.push({ model: name, op: 'create', args });
      return { id: `${name}-1`, ...args?.data };
    }),
    createMany: vi.fn(async (args) => {
      writes.push({ model: name, op: 'createMany', args });
      return { count: 0 };
    }),
    update: vi.fn(async (args) => {
      writes.push({ model: name, op: 'update', args });
      return {};
    }),
    updateMany: vi.fn(async () => ({ count: 0 })),
    aggregate: vi.fn(async () => ({ _sum: { points: 0 } })),
  });

  const prisma = {
    assessment: model('Assessment'),
    assessmentVersion: model('AssessmentVersion'),
    question: model('Question'),
    questionOption: model('QuestionOption'),
    acceptedAnswer: model('AcceptedAnswer'),
    packetTracerTemplate: model('PacketTracerTemplate'),
    packetTracerTestRun: model('PacketTracerTestRun'),
    auditLog: model('AuditLog'),
    classGroup: model('ClassGroup'),
    /**
     * The locked read `assertNoPacketTracerTemplate` issues, following `lockAttempt` in
     * `appeals.service.js`. Answered from `state.templateRows` so a test can put a template
     * in the row the lock returns.
     */
    $queryRaw: vi.fn(async () => state.templateRows),
    // The question service runs its write inside one; the callback receives the same
    // delegates, which is what lets `loadDraftVersion` reach the fixture.
    $transaction: vi.fn((fn) => fn(prisma)),
  };

  return {
    prisma,
    writes,
    state,
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
});

vi.mock('../../../core/config/prisma.js', () => ({ default: mocks.prisma }));
vi.mock('../../../core/utils/logger.js', () => ({ logger: mocks.logger }));

vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => ({
    ...(await importOriginal()),
    authenticate: (req, _res, next) => {
      if (mocks.state.user !== undefined) req.user = mocks.state.user;
      return next();
    },
  }),
);

const { errorHandler, notFoundHandler } = await import(
  '../../../core/middlewares/error.middleware.js'
);
const { requestIdMiddleware } = await import(
  '../../../core/middlewares/request-id.middleware.js'
);
const { default: assessmentRoutes } = await import(
  '../routes/assessment.routes.js'
);

const TEACHER_ID = 'teacher-0000-0000-0000-000000000001';
// UUIDs, because the Packet Tracer version routes validate their params as such — a
// readable id would be refused by the schema before the controller ever ran.
const ASSESSMENT_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const TEMPLATE_ID = '55555555-5555-4555-8555-555555555555';

function createApp() {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.use('/api/assessments', assessmentRoutes);
  app.use('/api', notFoundHandler);
  app.use(errorHandler);
  return app;
}

const app = createApp();

const questionsUrl = `/api/assessments/${ASSESSMENT_ID}/draft/questions`;
const settingUrl = `/api/assessments/${ASSESSMENT_ID}/versions/${VERSION_ID}/packet-tracer`;

const teach = () => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions: ['assessments:read', 'assessments:write'],
});

/** The row `loadDraftVersion` reads in the question service. */
const draftAssessment = (kind) => ({
  id: ASSESSMENT_ID,
  status: 'DRAFT',
  kind,
  versions: [{ id: VERSION_ID }],
});

/** The row `loadOwnedVersion` reads in the packet-tracer service. */
const draftVersion = (kind) => ({
  id: VERSION_ID,
  assessmentId: ASSESSMENT_ID,
  publishedAt: null,
  packetTracerTemplateId: null,
  packetTracerSpec: null,
  assessment: { id: ASSESSMENT_ID, teacherId: TEACHER_ID, type: 'EXAM', kind },
  packetTracerTemplate: null,
});

const QUESTION_BODY = {
  type: 'SHORT_TEXT',
  prompt: 'Quel protocole ?',
  points: 2,
  // `SHORT_TEXT` is refused by the schema without one — a 400 that would arrive before the
  // kind guard and hide the thing under test.
  acceptedAnswers: [{ value: 'MQTT' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.writes.length = 0;
  mocks.state.user = teach();
  mocks.state.assessment = draftAssessment('THEORETICAL');
  mocks.state.version = draftVersion('PRACTICAL');
  mocks.state.templateRows = [];

  mocks.prisma.assessment.findFirst.mockImplementation(
    async () => mocks.state.assessment,
  );
  mocks.prisma.assessmentVersion.findFirst.mockImplementation(
    async () => mocks.state.version,
  );
  mocks.prisma.question.count.mockResolvedValue(0);
  mocks.prisma.question.findFirst.mockResolvedValue(null);
  mocks.prisma.question.findMany.mockResolvedValue([]);
});

describe('a practical assessment answers 409 when a question is posted', () => {
  it('answers the documented status and code', async () => {
    mocks.state.assessment = draftAssessment('PRACTICAL');

    const response = await request(app).post(questionsUrl).send(QUESTION_BODY);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('ASSESSMENT_KIND_MISMATCH');
  });

  it('writes nothing', async () => {
    mocks.state.assessment = draftAssessment('PRACTICAL');

    await request(app).post(questionsUrl).send(QUESTION_BODY);

    expect(mocks.writes).toEqual([]);
  });

  it('still accepts one on a theoretical assessment', async () => {
    mocks.state.assessment = draftAssessment('THEORETICAL');

    const response = await request(app).post(questionsUrl).send(QUESTION_BODY);

    expect(response.status).toBeLessThan(300);
    expect(mocks.writes.some((write) => write.model === 'Question')).toBe(true);
  });

  it('still accepts one on a legacy assessment with no kind', async () => {
    mocks.state.assessment = draftAssessment(null);

    const response = await request(app).post(questionsUrl).send(QUESTION_BODY);

    expect(response.status).toBeLessThan(300);
  });

  it('still refuses a student before the kind is ever read', async () => {
    // Authority comes first: a session without `assessments:write` is refused by the
    // permission gate, not by the kind guard.
    mocks.state.assessment = draftAssessment('PRACTICAL');
    mocks.state.user = {
      userId: 'u',
      role: 'USER',
      roles: ['USER'],
      permissions: [],
    };

    const response = await request(app).post(questionsUrl).send(QUESTION_BODY);

    expect(response.status).toBe(403);
    expect(mocks.prisma.assessment.findFirst).not.toHaveBeenCalled();
  });
});

describe('a theoretical assessment answers 409 when Packet Tracer settings are saved', () => {
  it('answers the documented status and code', async () => {
    mocks.state.version = draftVersion('THEORETICAL');

    const response = await request(app)
      .patch(settingUrl)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('ASSESSMENT_KIND_MISMATCH');
  });

  it('writes nothing', async () => {
    mocks.state.version = draftVersion('THEORETICAL');

    await request(app).patch(settingUrl).send({ templateId: TEMPLATE_ID });

    expect(mocks.writes).toEqual([]);
  });

  it('still allows clearing on a theoretical assessment', async () => {
    mocks.state.version = draftVersion('THEORETICAL');

    const response = await request(app)
      .patch(settingUrl)
      .send({ templateId: null });

    expect(response.status).toBeLessThan(300);
    expect(
      mocks.writes.some((write) => write.model === 'AssessmentVersion'),
    ).toBe(true);
  });

  it('still accepts settings on a practical assessment', async () => {
    mocks.state.version = draftVersion('PRACTICAL');
    mocks.prisma.packetTracerTemplate.findFirst.mockResolvedValue({
      id: TEMPLATE_ID,
    });

    const response = await request(app)
      .patch(settingUrl)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBeLessThan(300);
  });

  it('still accepts settings on a legacy assessment with no kind', async () => {
    mocks.state.version = draftVersion(null);
    mocks.prisma.packetTracerTemplate.findFirst.mockResolvedValue({
      id: TEMPLATE_ID,
    });

    const response = await request(app)
      .patch(settingUrl)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBeLessThan(300);
  });

  it('still answers 404 for a version the teacher does not own', async () => {
    // Ownership is a predicate in the query, so a foreign row and a missing one answer the
    // same thing — and the kind is never read, so it cannot leak.
    mocks.prisma.assessmentVersion.findFirst.mockResolvedValue(null);

    const response = await request(app)
      .patch(settingUrl)
      .send({ templateId: TEMPLATE_ID });

    expect(response.status).toBe(404);
  });
});

describe('a legacy assessment answers 409 when it is made theoretical while holding a template', () => {
  const assessmentUrl = `/api/assessments/${ASSESSMENT_ID}`;

  it('answers the documented status and code', async () => {
    // The state the last two guards cannot see: the answer itself is what creates it.
    mocks.prisma.assessment.findFirst.mockResolvedValue(draftAssessment(null));
    mocks.state.templateRows = [{ template_id: 'template-1' }];

    const response = await request(app)
      .patch(assessmentUrl)
      .send({ kind: 'THEORETICAL' });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('ASSESSMENT_KIND_MISMATCH');
  });

  it('writes nothing', async () => {
    mocks.prisma.assessment.findFirst.mockResolvedValue(draftAssessment(null));
    mocks.state.templateRows = [{ template_id: 'template-1' }];

    await request(app).patch(assessmentUrl).send({ kind: 'THEORETICAL' });

    expect(mocks.writes).toEqual([]);
  });

  it('still allows it when no template is stored', async () => {
    mocks.prisma.assessment.findFirst.mockResolvedValue(draftAssessment(null));
    mocks.state.templateRows = [{ template_id: null }];
    mocks.prisma.assessment.updateMany.mockResolvedValue({ count: 1 });

    const response = await request(app)
      .patch(assessmentUrl)
      .send({ kind: 'THEORETICAL' });

    expect(response.status).toBeLessThan(300);
  });

  it('still allows answering PRACTICAL while a template is stored', async () => {
    // The direction that agrees with the stored template is not refused.
    mocks.prisma.assessment.findFirst.mockResolvedValue(draftAssessment(null));
    mocks.state.templateRows = [{ template_id: 'template-1' }];
    mocks.prisma.assessment.updateMany.mockResolvedValue({ count: 1 });

    const response = await request(app)
      .patch(assessmentUrl)
      .send({ kind: 'PRACTICAL' });

    expect(response.status).toBeLessThan(300);
  });

  it('still answers 400 for a kind the backend does not know', async () => {
    const response = await request(app)
      .patch(assessmentUrl)
      .send({ kind: 'SOMETHING' });

    expect(response.status).toBe(400);
  });
});

describe('the refusal is distinguishable from a validation failure', () => {
  it('is a conflict, not a 400', async () => {
    // A `400` would tell the teacher their request was malformed. It was not: the body is
    // valid and the assessment is the wrong kind.
    mocks.state.assessment = draftAssessment('PRACTICAL');

    const response = await request(app).post(questionsUrl).send(QUESTION_BODY);

    expect(response.status).not.toBe(400);
    expect(response.status).toBe(409);
  });

  it('still answers 400 for a body that really is malformed', async () => {
    mocks.state.assessment = draftAssessment('THEORETICAL');

    const response = await request(app)
      .post(questionsUrl)
      .send({ type: 'SHORT_TEXT' });

    expect(response.status).toBe(400);
  });
});
