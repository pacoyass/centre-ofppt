import { readFile, stat } from 'node:fs/promises';
import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `/api/classes` — route surface, authorization chain and ownership policy.
 *
 * ## Why this file was rewritten
 *
 * The previous revision asserted the *Roadmap item 1.2 scaffold* contract:
 * `GET /api/classes` answered a hardcoded empty page, issued no database query,
 * and no other method and no `:classId` route existed at all. Feature 1 —
 * "Complete Classes Management", authorised by the owner on 2026-11-05 —
 * deliberately replaced that scaffold with the real classes API, which is
 * precisely what those scaffold-boundary assertions forbade. Fourteen of them
 * therefore failed: not because the implementation regressed, but because the
 * contract they encoded had been intentionally superseded.
 *
 * Rewriting the file is part of that authorised change, not a way to hide a
 * regression. The rules applied here:
 *
 * 1. **Every security assertion survives.** The authorization chain, the
 *    client-supplied-identity checks and the 404-not-403 ownership policy are
 *    all still asserted. Two that had been passing *vacuously* — they compared
 *    two identically failing responses — now assert real behaviour.
 * 2. **The removed scaffold assertions are replaced, not deleted.** The write
 *    surface (`POST /`, `PATCH /:classId`, `POST /:classId/archive`,
 *    `POST /:classId/restore`) did not exist when this file was written, so it
 *    now carries its own authorization tests. The covered attack surface is
 *    strictly larger than the surface it replaced.
 * 3. **Nothing still true is dropped.** `DELETE` remains absent (BR-1.8). The
 *    Phase 2 sub-resources and the enrollment *edit* route
 *    (`PATCH /api/enrollments/:id`) were offered later, in their own slices, and
 *    are covered by `academic-roster-routes.test.js`,
 *    `academic-enrollment-routes.test.js` and
 *    `academic-enrollment-status-routes.test.js`; each was removed from the
 *    not-offered list here rather than left asserting a boundary that moved.
 *
 * Isolated from PostgreSQL and Redis: the shared Prisma client is replaced by a
 * mock, so importing the router never constructs a client or a pool.
 */

const { prismaMock, state } = vi.hoisted(() => ({
  prismaMock: {
    classGroup: {
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    // `groupBy` is how the list endpoint counts now: the installed client rejects
    // Prisma's `_count: { select }` argument, exactly as this suite's 500 proved.
    enrollment: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    assessmentVersionClass: { count: vi.fn(), groupBy: vi.fn() },
    academicYear: { findFirst: vi.fn() },
  },
  state: { user: undefined },
}));

vi.mock('../core/config/prisma.js', () => ({ default: prismaMock }));

// `authenticate` is replaced so each test can choose the request context.
// `authorize` and `requirePermission` stay real, so the role gate and the
// permission gate are genuinely exercised rather than assumed.
vi.mock('../core/middlewares/auth.middleware.js', async (importOriginal) => {
  const actual = await importOriginal();

  return {
    ...actual,
    authenticate: (req, _res, next) => {
      req.user = state.user;
      next();
    },
  };
});

const classRoutes = (
  await import('../modules/academics/routes/class.routes.js')
).default;
const { ClassService } = await import(
  '../modules/academics/services/class.service.js'
);
const { errorHandler } = await import(
  '../core/middlewares/error.middleware.js'
);

const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const CLASS_ID = '11111111-1111-4111-8111-111111111111';
const ACTING_TEACHER_ID = 'teacher-a-id';

// The TEACHER grant set for classes (`role-catalogue.js`, roadmap item 1.7).
const TEACHER_PERMISSIONS = ['classes:read', 'classes:write'];

const teacher = (overrides = {}) => ({
  userId: ACTING_TEACHER_ID,
  role: 'TEACHER',
  roles: ['TEACHER'],
  permissions: [...TEACHER_PERMISSIONS],
  name: 'A. Teacher',
  email: 'teacher@ofppt.ma',
  sessionId: 'session-1',
  ...overrides,
});

/**
 * One complete `ClassGroup` row as Prisma would return it, including the two
 * columns the serializer must never expose.
 */
const classRow = (overrides = {}) => ({
  id: CLASS_ID,
  name: 'Réseaux — Groupe A',
  code: 'RES-101',
  description: 'Introduction aux réseaux',
  status: 'ACTIVE',
  teacherId: ACTING_TEACHER_ID,
  nameNormalized: 'reseaux-groupe-a-normalized',
  academicYearId: null,
  archivedAt: null,
  createdAt: new Date('2026-11-01T00:00:00.000Z'),
  updatedAt: new Date('2026-11-01T00:00:00.000Z'),
  _count: { enrollments: 0, versionClasses: 0 },
  ...overrides,
});

const app = express();
app.use(express.json());
app.use('/api/classes', classRoutes);
app.use(errorHandler);

const get = (path) => request(app).get(path);

/** The four write routes, as `[method, path]`, for the shared auth matrix. */
const WRITE_ROUTES = [
  ['post', '/api/classes'],
  ['patch', `/api/classes/${CLASS_ID}`],
  ['post', `/api/classes/${CLASS_ID}/archive`],
  ['post', `/api/classes/${CLASS_ID}/restore`],
];

beforeEach(() => {
  vi.clearAllMocks();
  state.user = teacher();

  // Defaults: an empty, owned, queryable store. Individual tests override.
  prismaMock.classGroup.findMany.mockResolvedValue([]);
  prismaMock.classGroup.count.mockResolvedValue(0);
  prismaMock.classGroup.findUnique.mockResolvedValue(null);
  prismaMock.classGroup.findFirst.mockResolvedValue(null);
  prismaMock.enrollment.findMany.mockResolvedValue([]);
  prismaMock.enrollment.count.mockResolvedValue(0);
  prismaMock.assessmentVersionClass.count.mockResolvedValue(0);
  prismaMock.enrollment.groupBy.mockResolvedValue([]);
  prismaMock.assessmentVersionClass.groupBy.mockResolvedValue([]);
  prismaMock.academicYear.findFirst.mockResolvedValue(null);
});

describe('GET /api/classes — authorization chain', () => {
  it('allows an authenticated TEACHER', async () => {
    const response = await get('/api/classes');

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('success');
  });

  it('returns 401 when the request is not authenticated', async () => {
    state.user = undefined;

    const response = await get('/api/classes');

    expect(response.status).toBe(401);
    expect(response.body.status).toBe('error');
  });

  it('returns 403 for a USER, as the Phase 1 exit criteria require', async () => {
    state.user = teacher({ role: 'USER', roles: ['USER'], permissions: [] });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
    expect(response.body.status).toBe('error');
  });

  it('returns 403 for an ADMIN-only account', async () => {
    state.user = teacher({
      role: 'ADMIN',
      roles: ['ADMIN'],
      permissions: [],
    });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
  });

  it('returns 403 for a SUPERADMIN-only account', async () => {
    state.user = teacher({
      role: 'SUPERADMIN',
      roles: ['SUPERADMIN'],
      permissions: [],
    });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
  });

  it('refuses the forbidden TEACHER + ADMIN combination academic access', async () => {
    // TEACHER + ADMIN is the other forbidden pair. The route's role gate admits
    // it (it holds TEACHER) and the academic middleware must refuse it.
    state.user = teacher({
      role: 'TEACHER',
      roles: ['TEACHER', 'ADMIN'],
      permissions: [...TEACHER_PERMISSIONS],
    });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
  });

  it('refuses the forbidden SUPERADMIN + TEACHER combination academic access', async () => {
    // TEACHER + SUPERADMIN is a forbidden role pair: it is rejected by the
    // invariant at every mutation and must never act as an academic actor.
    // A stale combined account therefore gets the academic denial, not a 200.
    state.user = teacher({
      role: 'SUPERADMIN',
      roles: ['SUPERADMIN', 'TEACHER'],
      permissions: [...TEACHER_PERMISSIONS],
    });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
  });

  it('returns 403 for a TEACHER holding no classes:read permission', async () => {
    state.user = teacher({ permissions: ['assessments:read'] });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('classes:read');
  });

  it('returns 403 for a TEACHER holding classes:write but not classes:read', async () => {
    // The read chain must require `classes:read` specifically; holding the
    // sibling write permission is not enough.
    state.user = teacher({ permissions: ['classes:write'] });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('classes:read');
  });

  it('applies the role gate before the permission gate', async () => {
    // An ADMIN-only account also lacks classes:read. The refusal must come from
    // the role gate, so it must not mention the permission.
    state.user = teacher({ role: 'ADMIN', roles: ['ADMIN'], permissions: [] });

    const response = await get('/api/classes');

    expect(response.status).toBe(403);
    expect(response.body.message).not.toContain('classes:read');
  });
});

describe('GET /api/classes — response contract', () => {
  it('answers the documented envelope with an empty page', async () => {
    const response = await get('/api/classes');

    expect(response.body).toEqual({
      status: 'success',
      data: {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      },
    });
  });

  it('returns 200 rather than 501 for the list route', async () => {
    const response = await get('/api/classes');

    expect(response.status).not.toBe(501);
    expect(response.status).toBe(200);
  });

  it('returns an array for items', async () => {
    const response = await get('/api/classes');

    expect(Array.isArray(response.body.data.items)).toBe(true);
  });

  it('derives total and totalPages from the counted total', async () => {
    prismaMock.classGroup.findMany.mockResolvedValue([classRow()]);
    prismaMock.classGroup.count.mockResolvedValue(25);

    const response = await get('/api/classes?limit=10');

    expect(response.body.data.total).toBe(25);
    expect(response.body.data.limit).toBe(10);
    expect(response.body.data.totalPages).toBe(3);
    expect(response.body.data.items).toHaveLength(1);
  });

  it('never exposes teacherId or nameNormalized through the serializer', async () => {
    // The serializer is a security boundary: `teacherId` is internal ownership
    // state and `nameNormalized` is a derived index column.
    prismaMock.classGroup.findMany.mockResolvedValue([classRow()]);
    prismaMock.classGroup.count.mockResolvedValue(1);

    const response = await get('/api/classes');
    const serialized = JSON.stringify(response.body);

    expect(response.status).toBe(200);
    expect(response.body.data.items[0].id).toBe(CLASS_ID);
    expect(response.body.data.items[0].name).toBe('Réseaux — Groupe A');
    expect(serialized).not.toContain('teacherId');
    expect(serialized).not.toContain(ACTING_TEACHER_ID);
    expect(serialized).not.toContain('nameNormalized');
    expect(serialized).not.toContain('reseaux-groupe-a-normalized');
  });

  it('rejects a page limit above the documented maximum instead of trusting it', async () => {
    // `CLASS_PAGE_LIMIT_MAX` is 100 and the schema *rejects* an over-large
    // limit; it is never silently honoured, and no query is issued.
    const response = await get('/api/classes?limit=100000');

    expect(response.status).toBe(400);
    expect(response.body.status).toBe('error');
    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /api/classes — client-supplied identity is ignored', () => {
  it('ignores a teacherId query parameter', async () => {
    const baseline = await get('/api/classes');
    const spoofed = await get(`/api/classes?teacherId=${OTHER_ID}`);

    expect(baseline.status).toBe(200);
    expect(spoofed.status).toBe(200);
    expect(spoofed.body).toEqual(baseline.body);
    expect(
      prismaMock.classGroup.findMany.mock.calls[0][0].where.teacherId,
    ).toBe(ACTING_TEACHER_ID);
  });

  it('ignores ownership asserted through request headers', async () => {
    const response = await request(app)
      .get('/api/classes')
      .set('x-teacher-id', OTHER_ID)
      .set('x-owner-id', OTHER_ID)
      .set('x-user-id', OTHER_ID);

    expect(response.status).toBe(200);
    expect(response.body.data.items).toEqual([]);
    expect(
      prismaMock.classGroup.findMany.mock.calls[0][0].where.teacherId,
    ).toBe(ACTING_TEACHER_ID);
  });

  it('never echoes a client-supplied identifier back in the response', async () => {
    const response = await get(
      `/api/classes?teacherId=${OTHER_ID}&ownerTeacherId=${OTHER_ID}`,
    );

    expect(JSON.stringify(response.body)).not.toContain(OTHER_ID);
  });

  it('never widens the ownership scope when every filter is supplied', async () => {
    const response = await get(
      '/api/classes?status=ALL&search=x&page=2&limit=50&sort=createdAt&order=asc',
    );

    expect(response.status).toBe(200);

    const args = prismaMock.classGroup.findMany.mock.calls[0][0];

    // `status=ALL` is a documented value (BR-1.6) and must not add a status
    // filter; paging is applied inside the caller's scope; and the scope itself
    // must never move off the authenticated teacher.
    expect(args.where.teacherId).toBe(ACTING_TEACHER_ID);
    expect(args.where.status).toBeUndefined();
    expect(args.skip).toBe(50);
    expect(args.take).toBe(50);
  });
});

describe('GET /api/classes/:classId — ownership policy', () => {
  it('answers 200 for a class owned by the caller', async () => {
    prismaMock.classGroup.findUnique.mockResolvedValue(classRow());
    prismaMock.classGroup.findFirst.mockResolvedValue(classRow());

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.data.class.id).toBe(CLASS_ID);
  });

  it('answers 404 — never 403 — for a class owned by another teacher', async () => {
    // The 404-not-403 policy (system_architecture.md § 6) exists so class ids
    // cannot be probed for existence.
    prismaMock.classGroup.findUnique.mockResolvedValue(
      classRow({ teacherId: OTHER_ID }),
    );

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(prismaMock.classGroup.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 for a class that does not exist', async () => {
    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
  });

  it('returns 403 for a USER before any ownership lookup happens', async () => {
    state.user = teacher({ role: 'USER', roles: ['USER'], permissions: [] });

    const response = await get(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(403);
    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });
});

describe('write routes — authorization chain', () => {
  it.each(
    WRITE_ROUTES,
  )('returns 401 for an unauthenticated %s %s', async (method, path) => {
    state.user = undefined;

    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(401);
  });

  it.each(
    WRITE_ROUTES,
  )('returns 403 for a USER on %s %s', async (method, path) => {
    state.user = teacher({ role: 'USER', roles: ['USER'], permissions: [] });

    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(403);
  });

  it.each(
    WRITE_ROUTES,
  )('returns 403 for an ADMIN-only account on %s %s', async (method, path) => {
    state.user = teacher({ role: 'ADMIN', roles: ['ADMIN'], permissions: [] });

    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(403);
  });

  it.each(
    WRITE_ROUTES,
  )('returns 403 for a TEACHER holding classes:read but not classes:write on %s %s', async (method, path) => {
    state.user = teacher({ permissions: ['classes:read'] });

    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('classes:write');
  });

  it('routes POST /api/classes and rejects an empty body with 400', async () => {
    // A 400 rather than a 404 proves the route exists and the whole
    // authorization chain passed before validation ran.
    const response = await request(app).post('/api/classes').send({});

    expect(response.status).toBe(400);
    expect(prismaMock.classGroup.create).not.toHaveBeenCalled();
  });

  it('routes PATCH /api/classes/:classId and rejects an empty patch with 400', async () => {
    const response = await request(app)
      .patch(`/api/classes/${CLASS_ID}`)
      .send({});

    expect(response.status).toBe(400);
    expect(prismaMock.classGroup.update).not.toHaveBeenCalled();
  });

  it('routes POST /api/classes/:classId/archive through the ownership guard', async () => {
    // A valid identifier passes validation, so the 404 comes from
    // `loadOwnedClass` finding nothing the caller owns.
    const response = await request(app)
      .post(`/api/classes/${CLASS_ID}/archive`)
      .send({});

    expect(response.status).toBe(404);
    expect(prismaMock.classGroup.findUnique).toHaveBeenCalled();
  });

  it('routes POST /api/classes/:classId/restore through the ownership guard', async () => {
    const response = await request(app)
      .post(`/api/classes/${CLASS_ID}/restore`)
      .send({});

    expect(response.status).toBe(404);
    expect(prismaMock.classGroup.findUnique).toHaveBeenCalled();
  });

  it('refuses an over-long class identifier before the ownership lookup', async () => {
    // `classIdParams` bounds the identifier at 64 characters, so an over-long
    // one is rejected by validation and never used to probe the database.
    const response = await request(app)
      .post(`/api/classes/${'a'.repeat(65)}/archive`)
      .send({});

    expect(response.status).toBe(400);
    expect(prismaMock.classGroup.findUnique).not.toHaveBeenCalled();
  });

  it('answers 404 — not 400 — for a well-formed but unknown identifier', async () => {
    // `classIdParams` deliberately does not require a UUID shape: "no such
    // class" is the ownership guard's 404, so a syntactically odd identifier
    // cannot be used to tell "invalid" apart from "not yours".
    const response = await request(app)
      .post('/api/classes/not-a-uuid/archive')
      .send({});

    expect(response.status).toBe(404);
  });
});

describe('phase boundary — operations that are still not offered', () => {
  it('does not implement DELETE /api/classes/:classId (BR-1.8)', async () => {
    const response = await request(app).delete(`/api/classes/${CLASS_ID}`);

    expect(response.status).toBe(404);
    expect(prismaMock.classGroup.delete).not.toHaveBeenCalled();
  });

  it.each([
    ['put', `/api/classes/${CLASS_ID}`],
  ])('does not implement %s %s', async (method, path) => {
    const response = await request(app)[method](path).send({});

    expect(response.status).toBe(404);
  });
});

describe('database access', () => {
  it('scopes the list query to the authenticated teacher', async () => {
    await get('/api/classes');

    expect(prismaMock.classGroup.findMany).toHaveBeenCalledTimes(1);
    expect(prismaMock.classGroup.count).toHaveBeenCalledTimes(1);
    expect(
      prismaMock.classGroup.findMany.mock.calls[0][0].where.teacherId,
    ).toBe(ACTING_TEACHER_ID);
    expect(prismaMock.classGroup.count.mock.calls[0][0].where.teacherId).toBe(
      ACTING_TEACHER_ID,
    );
  });

  it('performs no write of any kind on a read', async () => {
    await get('/api/classes');

    expect(prismaMock.classGroup.create).not.toHaveBeenCalled();
    expect(prismaMock.classGroup.update).not.toHaveBeenCalled();
    expect(prismaMock.classGroup.delete).not.toHaveBeenCalled();
  });

  it('issues exactly one request pair per list call', async () => {
    await get('/api/classes');
    await get('/api/classes');

    expect(prismaMock.classGroup.findMany).toHaveBeenCalledTimes(2);
    expect(prismaMock.classGroup.count).toHaveBeenCalledTimes(2);
  });
});

describe('ClassService.listClasses', () => {
  it('returns the documented page shape', async () => {
    const page = await ClassService.listClasses({
      teacherId: ACTING_TEACHER_ID,
    });

    expect(page).toEqual({ items: [], total: 0, page: 1, limit: 20 });
  });

  it('fails closed when the teacher scope is absent', async () => {
    await expect(ClassService.listClasses({})).rejects.toMatchObject({
      statusCode: 401,
      code: 'AUTH_MISSING',
    });
  });

  it('fails closed when called with no scope at all', async () => {
    await expect(ClassService.listClasses()).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('fails closed when the teacher id is not a string', async () => {
    await expect(
      ClassService.listClasses({ teacherId: 1234 }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it('always scopes its own query by the caller', async () => {
    await ClassService.listClasses({ teacherId: ACTING_TEACHER_ID });

    expect(
      prismaMock.classGroup.findMany.mock.calls[0][0].where.teacherId,
    ).toBe(ACTING_TEACHER_ID);
  });

  it('does not query at all when the scope is missing', async () => {
    await expect(ClassService.listClasses({})).rejects.toThrow();

    expect(prismaMock.classGroup.findMany).not.toHaveBeenCalled();
  });
});

describe('module scaffolding', () => {
  const base = new URL('../modules/academics/', import.meta.url);

  it.each([
    'routes',
    'controllers',
    'services',
    'schemas',
    'middlewares',
  ])('provides the %s directory required by the Phase 1.2 scaffold', async (directory) => {
    const info = await stat(new URL(directory, base));

    expect(info.isDirectory()).toBe(true);
  });

  it('guards every :classId route behind the ownership guard', async () => {
    const source = await readFile(
      new URL('routes/class.routes.js', base),
      'utf8',
    );
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^[ \t]*\/\/.*$/gm, '')
      .replace(/^[ \t]*import .*$/gm, '');

    // Six `:classId` routes exist (get, patch, archive, restore, students,
    // enrollments) and every one of them reclaims ownership before reaching its
    // controller.
    expect(code).toMatch(/:classId/);
    expect(code.match(/loadOwnedClass/g) ?? []).toHaveLength(6);
  });

  it('orders the read chain as authenticate → authorize → requirePermission', async () => {
    const source = await readFile(
      new URL('routes/class.routes.js', base),
      'utf8',
    );
    const chain = source.slice(
      source.indexOf('const readChain = ['),
      source.indexOf('const writeChain = ['),
    );

    const authenticateAt = chain.indexOf('authenticate');
    const authorizeAt = chain.indexOf("authorize('TEACHER')");
    const permissionAt = chain.indexOf("requirePermission('classes:read')");

    expect(authenticateAt).toBeGreaterThan(-1);
    expect(authorizeAt).toBeGreaterThan(authenticateAt);
    expect(permissionAt).toBeGreaterThan(authorizeAt);
  });

  it('orders the write chain as authenticate → authorize → requirePermission', async () => {
    const source = await readFile(
      new URL('routes/class.routes.js', base),
      'utf8',
    );
    const chain = source.slice(source.indexOf('const writeChain = ['));

    const authenticateAt = chain.indexOf('authenticate');
    const authorizeAt = chain.indexOf("authorize('TEACHER')");
    const permissionAt = chain.indexOf("requirePermission('classes:write')");

    expect(authenticateAt).toBeGreaterThan(-1);
    expect(authorizeAt).toBeGreaterThan(authenticateAt);
    expect(permissionAt).toBeGreaterThan(authorizeAt);
  });

  it('declares no hard-delete route', async () => {
    const source = await readFile(
      new URL('routes/class.routes.js', base),
      'utf8',
    );

    expect(source).not.toMatch(/router\.delete/);
  });

  it('mounts the academic router at /api/classes', async () => {
    const indexSource = await readFile(
      new URL('../index.js', import.meta.url),
      'utf8',
    );

    expect(indexSource).toMatch(
      /from '\.\/modules\/academics\/routes\/class\.routes\.js'/,
    );
    expect(indexSource).toMatch(/app\.use\('\/api\/classes', classRoutes\)/);
  });
});
