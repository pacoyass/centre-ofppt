import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `POST /api/imports` — the route surface, the authorization chain and the
 * request gate (`api_contracts.md` § 4).
 *
 * `importService` is replaced, not exercised: it carries 55 focused tests of its
 * own, and what is unproven here is the HTTP layer — who may call it, in what
 * order the gates run, what `fileType` the upload maps to, and what status each
 * outcome answers. The real multer chain (3.6) and the real `errorHandler` are
 * mounted, so a magic-byte rejection and an error envelope are both genuine.
 *
 * `importLimiter` is replaced by a pass-through: a real 10-per-window counter
 * shared across a file of tests would start refusing requests partway through and
 * turn an ordering detail into a flake. Its own definition is asserted in
 * `__tests__/import-limiter.test.js`.
 */

const { importServiceMock, state } = vi.hoisted(() => ({
  importServiceMock: {
    createBatch: vi.fn(),
    getBatch: vi.fn(),
    listRows: vi.fn(),
    updateRow: vi.fn(),
    bulkSetResolution: vi.fn(),
    confirmBatch: vi.fn(),
    cancelBatch: vi.fn(),
  },
  state: { user: undefined },
}));

vi.mock('../services/import.service.js', () => ({
  importService: importServiceMock,
}));

vi.mock('../../../core/middlewares/distributed-limiter.middleware.js', () => ({
  importLimiter: (_req, _res, next) => next(),
}));

// `authenticate` is replaced so each test chooses its request context.
// `authorize` stays real, so the role gate is genuinely exercised.
vi.mock(
  '../../../core/middlewares/auth.middleware.js',
  async (importOriginal) => {
    const actual = await importOriginal();

    return {
      ...actual,
      authenticate: (req, _res, next) => {
        req.user = state.user;
        next();
      },
    };
  },
);

const importRoutes = (await import('../routes/import.routes.js')).default;
const { errorHandler } = await import(
  '../../../core/middlewares/error.middleware.js'
);

const CLASS_ID = '11111111-1111-4111-8111-111111111111';
const BATCH_ID = '22222222-2222-4222-8222-222222222222';
const ROW_ID = '33333333-3333-4333-8333-333333333333';
const TEACHER_ID = 'teacher-a-id';
const CSV = Buffer.from('Nom,Prénom\nEl Amrani,Yassine\n');

/** The roadmap's fixture corpus, read from disk rather than inlined. */
const FIXTURES = path.resolve(
  import.meta.dirname,
  '../../../__tests__/fixtures/imports',
);

const teacher = (overrides = {}) => ({
  userId: TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions: [],
  sessionId: 'session-1',
  ...overrides,
});

const app = express();
// The JSON body parser is what makes `req.body` exist for the non-multipart
// routes; the upload parses its own multipart body through multer.
app.use(express.json());
app.use('/api/imports', importRoutes);
app.use(errorHandler);

/**
 * Posts a multipart body. Omitting `file` sends only the class field, which is
 * how a request with no upload reaches the gate.
 */
const post = ({
  file,
  mimetype = 'text/csv',
  filename = 'liste.csv',
  fields,
} = {}) => {
  const call = request(app).post('/api/imports');
  for (const [name, value] of Object.entries(
    fields ?? { classGroupId: CLASS_ID },
  )) {
    call.field(name, value);
  }
  if (file !== undefined) {
    call.attach('file', file, { filename, contentType: mimetype });
  }
  return call;
};

const createdBatch = () => ({
  batch: {
    id: 'b1',
    classGroupId: CLASS_ID,
    fileName: 'liste.csv',
    fileType: 'CSV',
    status: 'PARSED',
    totalRows: 1,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  state.user = teacher();
  importServiceMock.createBatch.mockResolvedValue(createdBatch());
  importServiceMock.getBatch.mockResolvedValue(createdBatch());
  importServiceMock.listRows.mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    limit: 50,
  });
  importServiceMock.updateRow.mockResolvedValue({
    row: { id: ROW_ID, resolution: 'SKIP' },
    batch: { id: BATCH_ID, validRows: 0 },
  });
  importServiceMock.bulkSetResolution.mockResolvedValue({
    updated: 2,
    batch: { id: BATCH_ID, resolution: 'SKIP' },
  });
  importServiceMock.confirmBatch.mockResolvedValue({
    alreadyConfirmed: false,
    batch: { id: BATCH_ID, status: 'CONFIRMED', createdCount: 3 },
    failures: [],
  });
  importServiceMock.cancelBatch.mockResolvedValue({
    batch: { id: BATCH_ID, status: 'CANCELLED' },
  });
});

describe('POST /api/imports — authorization', () => {
  it('answers 401 when the request carries no user', async () => {
    state.user = undefined;

    const response = await post({ file: CSV });

    expect(response.status).toBe(401);
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it.each([
    'USER',
    'ADMIN',
    'SUPERADMIN',
  ])('refuses %s with 403 ROLE_NOT_ALLOWED', async (role) => {
    // There is deliberately no SUPERADMIN academic bypass: a superadmin who is
    // not also a teacher is refused here (`api_contracts.md` § 1.1).
    state.user = teacher({ role, roles: [role] });

    const response = await post({ file: CSV });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it('admits a TEACHER', async () => {
    const response = await post({ file: CSV });

    expect(response.status).toBe(201);
  });

  it('takes the acting teacher from the session, never the body', async () => {
    await post({
      file: CSV,
      fields: { classGroupId: CLASS_ID, actingTeacherId: 'someone-else' },
    });

    expect(importServiceMock.createBatch).toHaveBeenCalledWith(
      expect.objectContaining({ actingTeacherId: TEACHER_ID }),
    );
  });
});

describe('POST /api/imports — the request gate', () => {
  it('answers 400 when no file is attached', async () => {
    const response = await post({});

    expect(response.status).toBe(400);
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it('answers 400 for a class field the schema refuses', async () => {
    for (const fields of [{}, { classGroupId: '' }]) {
      const response = await post({ file: CSV, fields });

      expect(response.status, JSON.stringify(fields)).toBe(400);
    }
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it('refuses markup sent as a CSV before the service sees it', async () => {
    const response = await post({
      file: Buffer.from('<!doctype html><html></html>'),
    });

    expect(response.status).toBe(400);
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it('refuses a MIME type off the allowlist', async () => {
    const response = await post({ file: CSV, mimetype: 'image/png' });

    expect(response.status).toBe(400);
    expect(importServiceMock.createBatch).not.toHaveBeenCalled();
  });

  it('runs the gates before the body schema, so a refusal leaks no shape', async () => {
    // No user AND a missing class field: the answer is 401, not 400.
    state.user = undefined;

    const response = await post({ file: CSV, fields: {} });

    expect(response.status).toBe(401);
  });
});

describe('POST /api/imports — file type mapping', () => {
  // A real PDF, not the CSV bytes: the magic-byte gate runs before this and would
  // refuse `%PDF`-less content sent as `application/pdf` — which is its job.
  const PDF = fs.readFileSync(path.join(FIXTURES, 'list.pdf'));

  it.each([
    ['application/pdf', 'PDF', () => PDF],
    ['text/csv', 'CSV', () => CSV],
    ['text/plain', 'CSV', () => CSV],
  ])('maps %s to %s', async (mimetype, fileType, bytes) => {
    await post({
      file: bytes(),
      mimetype,
      filename: `liste.${fileType.toLowerCase()}`,
    });

    expect(importServiceMock.createBatch).toHaveBeenCalledWith(
      expect.objectContaining({ fileType }),
    );
  });

  it('passes the bytes and the display name through', async () => {
    await post({ file: CSV, filename: 'liste.csv' });

    expect(importServiceMock.createBatch).toHaveBeenCalledWith({
      actingTeacherId: TEACHER_ID,
      classGroupId: CLASS_ID,
      fileName: 'liste.csv',
      fileType: 'CSV',
      bytes: CSV,
    });
  });
});

describe('POST /api/imports — success', () => {
  it('answers 201 with the contract envelope', async () => {
    const response = await post({ file: CSV });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      status: 'success',
      data: createdBatch(),
    });
  });
});

describe('the router is reachable', () => {
  const source = () =>
    fs.readFileSync(
      new URL('../routes/import.routes.js', import.meta.url),
      'utf8',
    );

  it('is imported and mounted under /api/imports', () => {
    // A router that exists but is never mounted answers 404 for every route while
    // its own tests keep passing: this is the wiring, asserted where it lives.
    const index = fs.readFileSync(
      new URL('../../../index.js', import.meta.url),
      'utf8',
    );

    expect(index).toContain(
      "import importRoutes from './modules/academics/routes/import.routes.js'",
    );
    expect(index).toContain("app.use('/api/imports', importRoutes)");
  });

  it('mounts the import limiter on the upload chain only', () => {
    // The limiter is replaced by a pass-through in this file (a shared counter
    // would flake), so its *presence on the chain* needs its own assertion —
    // without it, dropping the limiter would leave every test above green.
    expect(source()).toContain(
      "import { importLimiter } from '../../../core/middlewares/distributed-limiter.middleware.js'",
    );
    // Built from `teacherChain`, so the limiter cannot be applied to a route that
    // skipped the role gate.
    expect(source()).toMatch(
      /const uploadChain = \[\.\.\.teacherChain, importLimiter\]/,
    );
    // A limiter mounted after the upload would let an over-budget caller spend
    // parse and buffering work first.
    expect(source().indexOf('uploadChain,')).toBeLessThan(
      source().indexOf('uploadImportFile,'),
    );
  });

  it('declares every route of the contract surface', () => {
    // One assertion per published route, so a dropped route is a failure rather
    // than a silently smaller API.
    const routes = [
      ["router.post(\n  '/',", 'POST /'],
      ["router.get(\n  '/:batchId',", 'GET /:batchId'],
      ["router.get(\n  '/:batchId/rows',", 'GET /:batchId/rows'],
      [
        "router.post(\n  '/:batchId/rows/bulk-resolution',",
        'POST bulk-resolution',
      ],
      [
        "router.patch(\n  '/:batchId/rows/:rowId',",
        'PATCH /:batchId/rows/:rowId',
      ],
      ["router.post(\n  '/:batchId/confirm',", 'POST /:batchId/confirm'],
      ["router.post(\n  '/:batchId/cancel',", 'POST /:batchId/cancel'],
    ];

    for (const [needle, label] of routes) {
      expect(source(), label).toContain(needle);
    }
  });
});

describe('POST /api/imports — ownership', () => {
  it('surfaces the service 404 without disclosing whether the class exists', async () => {
    const { NotFoundError } = await import('../../../core/errors/errors.js');
    importServiceMock.createBatch.mockRejectedValue(
      new NotFoundError('Class not found'),
    );

    const response = await post({ file: CSV });

    expect(response.status).toBe(404);
    expect(response.body.status).toBe('error');
    // One message for "missing" and "not yours" — a class id cannot be probed.
    expect(response.body.message).toBe('Class not found');
  });

  it('surfaces 409 CLASS_ARCHIVED from the service', async () => {
    const { ConflictError } = await import('../../../core/errors/errors.js');
    importServiceMock.createBatch.mockRejectedValue(
      new ConflictError(
        'Cannot import students into an archived class',
        'CLASS_ARCHIVED',
      ),
    );

    const response = await post({ file: CSV });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('CLASS_ARCHIVED');
  });
});

/**
 * The remaining six routes of § 4.
 *
 * They share one authorization matrix rather than repeating it: every one of them
 * is a teacher-only route, and a route that lost `authorize` would be a real hole
 * whichever path it sat on.
 */
describe('the batch routes — authorization matrix', () => {
  const BATCH_ROUTES = [
    ['get', `/api/imports/${BATCH_ID}`],
    ['get', `/api/imports/${BATCH_ID}/rows`],
    ['patch', `/api/imports/${BATCH_ID}/rows/${ROW_ID}`],
    ['post', `/api/imports/${BATCH_ID}/rows/bulk-resolution`],
    ['post', `/api/imports/${BATCH_ID}/confirm`],
    ['post', `/api/imports/${BATCH_ID}/cancel`],
  ];

  it.each(
    BATCH_ROUTES,
  )('%s %s answers 401 without a user', async (method, path) => {
    state.user = undefined;

    const response = await request(app)[method](path);

    expect(response.status).toBe(401);
  });

  it.each(
    BATCH_ROUTES,
  )('%s %s answers 403 for a USER', async (method, path) => {
    state.user = teacher({ role: 'USER', roles: ['USER'] });

    const response = await request(app)[method](path);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ROLE_NOT_ALLOWED');
  });

  it.each(BATCH_ROUTES)('%s %s admits a TEACHER', async (method, path) => {
    const response = await request(app)[method](path);

    expect(response.status).not.toBe(401);
    expect(response.status).not.toBe(403);
  });
});

describe('GET /api/imports/:batchId', () => {
  it('returns the batch envelope', async () => {
    const response = await request(app).get(`/api/imports/${BATCH_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('success');
    expect(response.body.data).toEqual(createdBatch());
    expect(importServiceMock.getBatch).toHaveBeenCalledWith({
      batchId: BATCH_ID,
      actingTeacherId: TEACHER_ID,
    });
  });

  it('surfaces the service 404', async () => {
    const { NotFoundError } = await import('../../../core/errors/errors.js');
    importServiceMock.getBatch.mockRejectedValue(
      new NotFoundError('Import batch not found'),
    );

    const response = await request(app).get(`/api/imports/${BATCH_ID}`);

    expect(response.status).toBe(404);
  });
});

describe('GET /api/imports/:batchId/rows', () => {
  it('passes the typed filters to the service', async () => {
    const response = await request(app).get(
      `/api/imports/${BATCH_ID}/rows?resolution=SKIP&duplicateKind=IN_FILE&page=2&limit=25`,
    );

    expect(response.status).toBe(200);
    // `coerce`d: the service compares numbers, and Express hands over strings.
    expect(importServiceMock.listRows).toHaveBeenCalledWith({
      batchId: BATCH_ID,
      actingTeacherId: TEACHER_ID,
      filters: {
        resolution: 'SKIP',
        duplicateKind: 'IN_FILE',
        page: 2,
        limit: 25,
      },
    });
  });

  it('accepts PENDING as a filter even though it is not settable', async () => {
    const response = await request(app).get(
      `/api/imports/${BATCH_ID}/rows?resolution=PENDING`,
    );

    expect(response.status).toBe(200);
  });

  it('refuses a limit above the contract maximum', async () => {
    const response = await request(app).get(
      `/api/imports/${BATCH_ID}/rows?limit=201`,
    );

    expect(response.status).toBe(400);
    expect(importServiceMock.listRows).not.toHaveBeenCalled();
  });

  it('refuses an unknown duplicateKind', async () => {
    const response = await request(app).get(
      `/api/imports/${BATCH_ID}/rows?duplicateKind=NOPE`,
    );

    expect(response.status).toBe(400);
    expect(importServiceMock.listRows).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/imports/:batchId/rows/:rowId', () => {
  it('passes the changed fields through', async () => {
    const response = await request(app)
      .patch(`/api/imports/${BATCH_ID}/rows/${ROW_ID}`)
      .send({ firstName: 'Yassine', resolution: 'CREATE' });

    expect(response.status).toBe(200);
    expect(importServiceMock.updateRow).toHaveBeenCalledWith({
      batchId: BATCH_ID,
      rowId: ROW_ID,
      actingTeacherId: TEACHER_ID,
      changes: { firstName: 'Yassine', resolution: 'CREATE' },
    });
  });

  it('accepts null for an unmapped PDF row', async () => {
    // A PDF row is staged with no name, email or number (decision I), and is
    // corrected through this same endpoint.
    const response = await request(app)
      .patch(`/api/imports/${BATCH_ID}/rows/${ROW_ID}`)
      .send({ email: null, studentNumber: null });

    expect(response.status).toBe(200);
  });

  it('refuses PENDING as a resolution', async () => {
    // The contract refuses `PENDING` on every row: it is a stored default, never
    // something a client may set.
    const response = await request(app)
      .patch(`/api/imports/${BATCH_ID}/rows/${ROW_ID}`)
      .send({ resolution: 'PENDING' });

    expect(response.status).toBe(400);
    expect(importServiceMock.updateRow).not.toHaveBeenCalled();
  });

  it('refuses an unknown resolution', async () => {
    const response = await request(app)
      .patch(`/api/imports/${BATCH_ID}/rows/${ROW_ID}`)
      .send({ resolution: 'DELETE' });

    expect(response.status).toBe(400);
    expect(importServiceMock.updateRow).not.toHaveBeenCalled();
  });
});

describe('POST /api/imports/:batchId/rows/bulk-resolution', () => {
  it('passes the ids and the resolution through', async () => {
    const response = await request(app)
      .post(`/api/imports/${BATCH_ID}/rows/bulk-resolution`)
      .send({ rowIds: [ROW_ID], resolution: 'SKIP' });

    expect(response.status).toBe(200);
    expect(importServiceMock.bulkSetResolution).toHaveBeenCalledWith({
      batchId: BATCH_ID,
      rowIds: [ROW_ID],
      resolution: 'SKIP',
      actingTeacherId: TEACHER_ID,
    });
  });

  it('refuses an empty id list', async () => {
    const response = await request(app)
      .post(`/api/imports/${BATCH_ID}/rows/bulk-resolution`)
      .send({ rowIds: [], resolution: 'SKIP' });

    expect(response.status).toBe(400);
    expect(importServiceMock.bulkSetResolution).not.toHaveBeenCalled();
  });

  it('refuses more than 500 ids', async () => {
    const rowIds = Array.from({ length: 501 }, (_v, i) => `row-${i}`);

    const response = await request(app)
      .post(`/api/imports/${BATCH_ID}/rows/bulk-resolution`)
      .send({ rowIds, resolution: 'SKIP' });

    expect(response.status).toBe(400);
    expect(importServiceMock.bulkSetResolution).not.toHaveBeenCalled();
  });

  it('refuses PENDING', async () => {
    const response = await request(app)
      .post(`/api/imports/${BATCH_ID}/rows/bulk-resolution`)
      .send({ rowIds: [ROW_ID], resolution: 'PENDING' });

    expect(response.status).toBe(400);
  });
});

describe('POST /api/imports/:batchId/confirm', () => {
  it('returns the counts and forwards the audit actor', async () => {
    const response = await request(app)
      .post(`/api/imports/${BATCH_ID}/confirm`)
      .set('user-agent', 'import-suite/1.0')
      .send({ acknowledgeSkipped: true });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('success');

    const args = importServiceMock.confirmBatch.mock.calls[0][0];
    expect(args).toMatchObject({
      batchId: BATCH_ID,
      actingTeacherId: TEACHER_ID,
      acknowledgeSkipped: true,
    });
    expect(args.actor).toMatchObject({ userAgent: 'import-suite/1.0' });
    expect(typeof args.actor.ipAddress).toBe('string');
  });

  /**
   * `credential_handoff_contract.md` (§ 2 decisions 1 and 3, § 6.1).
   *
   * The response carries plaintext temporary passwords exactly once, so it must
   * never be retained by a proxy, a browser or a disk cache. The header is
   * asserted on the wire rather than in source: it is the response that is
   * cached, not the code that writes it.
   */
  describe('the one-time credential handoff', () => {
    const ONE_CREDENTIAL = {
      rowNumber: 2,
      studentProfileId: 's1',
      studentNumber: 'STU-7K4M2QC9',
      email: 'y.elamrani@ofppt.ma',
      temporaryPassword: 'Tmp-0ne-T1me',
    };

    it('forwards the credentials the service returns, unchanged', async () => {
      importServiceMock.confirmBatch.mockResolvedValue({
        alreadyConfirmed: false,
        batch: { id: BATCH_ID, status: 'CONFIRMED', createdCount: 1 },
        failures: [],
        credentials: [ONE_CREDENTIAL],
      });

      const response = await request(app).post(
        `/api/imports/${BATCH_ID}/confirm`,
      );

      expect(response.status).toBe(200);
      // The plaintext reaches the teacher: this is the handoff, and it is the only
      // place it can come from — the service stores only the hash.
      expect(response.body.data.credentials).toEqual([ONE_CREDENTIAL]);
    });

    it('marks the 200 non-cacheable', async () => {
      const response = await request(app).post(
        `/api/imports/${BATCH_ID}/confirm`,
      );

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers.pragma).toBe('no-cache');
    });

    it('marks the 409 non-cacheable too', async () => {
      // BR-3.25a asks for the treatment on the view, and a header applied on one
      // branch only is how the other branch loses it.
      importServiceMock.confirmBatch.mockResolvedValue({
        alreadyConfirmed: true,
        batch: { id: BATCH_ID, status: 'CONFIRMED', createdCount: 28 },
        failures: [],
      });

      const response = await request(app).post(
        `/api/imports/${BATCH_ID}/confirm`,
      );

      expect(response.status).toBe(409);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers.pragma).toBe('no-cache');
    });

    it('carries no credentials on the repeat confirm', async () => {
      // "Exactly once" (§ 2 decision 3): the stored result has no credentials
      // field, and the repeat must not invent one.
      importServiceMock.confirmBatch.mockResolvedValue({
        alreadyConfirmed: true,
        batch: { id: BATCH_ID, status: 'CONFIRMED', createdCount: 28 },
        failures: [],
      });

      const response = await request(app).post(
        `/api/imports/${BATCH_ID}/confirm`,
      );

      expect(response.status).toBe(409);
      expect(response.body.data).not.toHaveProperty('credentials');
    });
  });

  it('mounts the import limiter on the confirm chain', () => {
    // Decision 5 = A (2026-11-26). The limiter is a pass-through in this file, so
    // only the wiring can be asserted here; `import-limiter.test.js` covers its
    // behaviour.
    const routes = fs.readFileSync(
      new URL('../routes/import.routes.js', import.meta.url),
      'utf8',
    );

    expect(routes).toMatch(
      /const confirmChain = \[\.\.\.teacherChain, importLimiter\]/,
    );
    expect(routes).toContain('  confirmChain,');
  });

  it('accepts a body-less confirm', async () => {
    const response = await request(app).post(
      `/api/imports/${BATCH_ID}/confirm`,
    );

    expect(response.status).toBe(200);
    expect(importServiceMock.confirmBatch).toHaveBeenCalledWith(
      expect.objectContaining({ acknowledgeSkipped: false }),
    );
  });

  it('answers 409 IMPORT_BATCH_CONFIRMED with the same data on a repeat', async () => {
    // The contract's idempotency: a client that lost the first response reads the
    // stored counts instead of importing again.
    importServiceMock.confirmBatch.mockResolvedValue({
      alreadyConfirmed: true,
      batch: { id: BATCH_ID, status: 'CONFIRMED', createdCount: 28 },
      failures: [],
    });

    const response = await request(app).post(
      `/api/imports/${BATCH_ID}/confirm`,
    );

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('IMPORT_BATCH_CONFIRMED');
    expect(response.body.data.batch.createdCount).toBe(28);
  });

  it('surfaces the service 409 for an expired batch', async () => {
    const { ConflictError } = await import('../../../core/errors/errors.js');
    importServiceMock.confirmBatch.mockRejectedValue(
      new ConflictError('The batch has expired', 'IMPORT_BATCH_EXPIRED'),
    );

    const response = await request(app).post(
      `/api/imports/${BATCH_ID}/confirm`,
    );

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('IMPORT_BATCH_EXPIRED');
  });
});

describe('POST /api/imports/:batchId/cancel', () => {
  it('returns the cancelled batch', async () => {
    const response = await request(app).post(`/api/imports/${BATCH_ID}/cancel`);

    expect(response.status).toBe(200);
    expect(response.body.data.batch.status).toBe('CANCELLED');
    expect(importServiceMock.cancelBatch).toHaveBeenCalledWith({
      batchId: BATCH_ID,
      actingTeacherId: TEACHER_ID,
    });
  });
});
