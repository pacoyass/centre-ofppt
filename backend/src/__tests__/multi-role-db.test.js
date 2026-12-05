import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import 'dotenv/config';
import express from 'express';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * A-1-g: multi-role account support, exercised against the project's real
 * PostgreSQL database. These are integration tests: no Prisma mocks.
 *
 * Every fixture uses a random suffix and is removed in afterAll; existing rows
 * are never modified or deleted.
 */

const dbUrl = process.env.DATABASE_URL;

async function canConnect() {
  if (!dbUrl) return false;
  const client = new Client({ connectionString: dbUrl });
  try {
    await client.connect();
    await client.query('select 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

const dbUp = await canConnect();

describe.skipIf(!dbUp)('A-1-g multi-role accounts (real PostgreSQL)', () => {
  const suffix = randomUUID().slice(0, 8);
  const userIds = [];
  const roleIds = [];
  const permissionIds = [];

  let prisma;
  let generateAccessToken;
  let generateRefreshToken;
  let hashToken;
  let authenticate;
  let authorize;
  let requirePermission;
  let AdminService;
  let AuthService;
  let adminRouter;
  let rolesByName;

  async function createUser(tag, roleIdsToAssign = []) {
    const user = await prisma.user.create({
      data: {
        email: `a1g-${tag}-${suffix}@test.invalid`,
        name: `A1G ${tag}`,
        password: 'not-a-real-hash',
        isActive: true,
        emailVerified: new Date(),
        roleAssignments: {
          create: roleIdsToAssign.map((roleId) => ({ roleId })),
        },
      },
    });
    userIds.push(user.id);
    return user;
  }

  async function readRoles(userId) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { roleAssignments: { include: { role: true } } },
    });
    return user.roleAssignments.map((a) => a.role.name).sort();
  }

  async function tokenFor(userId) {
    // C-10: every ordinary access token is bound to a live session row.
    const sessionId = randomUUID();
    await prisma.refreshToken.create({
      data: {
        id: sessionId,
        tokenHash: `c10-a1g-${sessionId}`,
        userId,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    return generateAccessToken({ userId, sessionId });
  }

  async function authenticateToken(token) {
    const req = {
      headers: { authorization: `Bearer ${token}` },
      cookies: {},
      originalUrl: '/api/test',
      path: '/api/test',
    };
    let error;
    await authenticate(req, {}, (err) => {
      error = err;
    });
    if (error) throw error;
    return req;
  }

  async function createRole(name, permissionIds) {
    const role = await prisma.userRole.create({
      data: {
        name,
        isSystem: false,
        permissions: {
          create: permissionIds.map((permissionId) => ({ permissionId })),
        },
      },
    });
    roleIds.push(role.id);
    return role;
  }

  async function createPermission(tag) {
    const permission = await prisma.permission.create({
      data: {
        name: `a1g:${tag}-${suffix}`,
        resource: `a1g-${suffix}`,
        action: tag,
      },
    });
    permissionIds.push(permission.id);
    return permission;
  }

  /**
   * Applies the role/permission catalogue. A fresh isolated database needs this
   * run; an already-seeded one is a no-op because seed-roles.js is idempotent.
   * Same convention as a1c-academic-permissions.test.js.
   */
  function runSeed() {
    return spawnSync(
      process.execPath,
      [path.join(process.cwd(), 'prisma/seed-roles.js')],
      { cwd: process.cwd(), env: process.env, encoding: 'utf8' },
    );
  }

  beforeAll(async () => {
    prisma = (await import('../core/config/prisma.js')).default;

    const authUtils = await import('../core/utils/auth.js');
    generateAccessToken = authUtils.generateAccessToken;
    generateRefreshToken = authUtils.generateRefreshToken;
    hashToken = authUtils.hashToken;

    const middleware = await import('../core/middlewares/auth.middleware.js');
    authenticate = middleware.authenticate;
    authorize = middleware.authorize;
    requirePermission = middleware.requirePermission;

    AdminService = (await import('../modules/auth/services/admin.service.js'))
      .AdminService;
    AuthService = (await import('../modules/auth/services/auth.service.js'))
      .AuthService;
    adminRouter = (await import('../modules/auth/routes/admin.routes.js'))
      .default;

    // The catalogue must be applied before the assertions; a fresh database
    // needs this run, an already-seeded one is a no-op.
    const applied = runSeed();
    expect(applied.status, applied.stderr).toBe(0);

    rolesByName = Object.fromEntries(
      (await prisma.userRole.findMany()).map((role) => [role.name, role]),
    );

    expect(rolesByName.SUPERADMIN).toBeTruthy();
    expect(rolesByName.ADMIN).toBeTruthy();
    expect(rolesByName.TEACHER).toBeTruthy();
    expect(rolesByName.USER).toBeTruthy();
  });

  afterAll(async () => {
    if (!dbUp) return;
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { id: { in: roleIds } } });
    await prisma.permission.deleteMany({
      where: { id: { in: permissionIds } },
    });
  });

  it('is the only remaining source of role membership (users.roleId removed)', async () => {
    const columns = await prisma.$queryRaw`
      select column_name from information_schema.columns
      where table_name = 'users' and column_name = 'roleId'
    `;
    expect(columns).toHaveLength(0);

    const tables = await prisma.$queryRaw`
      select table_name from information_schema.tables
      where table_name = 'user_role_assignments'
    `;
    expect(tables).toHaveLength(1);
  });

  it('assigns SUPERADMIN and TEACHER to one account and persists both', async () => {
    const user = await createUser('superteacher', [
      rolesByName.SUPERADMIN.id,
      rolesByName.TEACHER.id,
    ]);

    expect(await readRoles(user.id)).toEqual(['SUPERADMIN', 'TEACHER']);

    // Re-read through a fresh query, not the original object.
    const reRead = await prisma.user.findUnique({
      where: { id: user.id },
      include: { roleAssignments: { include: { role: true } } },
    });
    expect(reRead.roleAssignments).toHaveLength(2);
  });

  it('rejects a duplicate user-role assignment at the database level', async () => {
    const user = await createUser('duplicate', [rolesByName.TEACHER.id]);

    await expect(
      prisma.userRoleAssignment.create({
        data: { userId: user.id, roleId: rolesByName.TEACHER.id },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const count = await prisma.userRoleAssignment.count({
      where: { userId: user.id },
    });
    expect(count).toBe(1);
  });

  it('keeps a pre-existing single-role user on that role', async () => {
    const user = await createUser('single', [rolesByName.USER.id]);

    expect(await readRoles(user.id)).toEqual(['USER']);

    const req = await authenticateToken(await tokenFor(user.id));
    expect(req.user.roles).toEqual(['USER']);
    expect(req.user.role).toBe('USER');
  });

  it('authorizes both roles simultaneously and keeps SUPERADMIN permissions effective', async () => {
    const user = await createUser('both', [
      rolesByName.SUPERADMIN.id,
      rolesByName.TEACHER.id,
    ]);

    const req = await authenticateToken(await tokenFor(user.id));

    expect(req.user.roles.sort()).toEqual(['SUPERADMIN', 'TEACHER']);
    expect(req.user.role).toBe('SUPERADMIN');

    // Both capabilities are reachable in the same session, no role switching.
    expect(() => authorize('SUPERADMIN')(req, {}, () => {})).not.toThrow();
    expect(() => authorize('TEACHER')(req, {}, () => {})).not.toThrow();
    expect(() => authorize('ADMIN')(req, {}, () => {})).toThrow();
  });

  it('aggregates effective permissions as the union of every assigned role', async () => {
    const p1 = await createPermission('read');
    const p2 = await createPermission('write');
    const roleA = await createRole(`A1G_READ_${suffix}`, [p1.id]);
    const roleB = await createRole(`A1G_WRITE_${suffix}`, [p2.id]);

    const user = await createUser('union', [roleA.id, roleB.id]);
    const req = await authenticateToken(await tokenFor(user.id));

    expect(req.user.permissions.sort()).toEqual([p1.name, p2.name].sort());

    // Neither role grants ADMIN/SUPERADMIN, so the permission union is the
    // only thing that can authorize these checks.
    expect(() => requirePermission(p1.name)(req, {}, () => {})).not.toThrow();
    expect(() => requirePermission(p2.name)(req, {}, () => {})).not.toThrow();
    expect(() =>
      requirePermission(`a1g:missing-${suffix}`)(req, {}, () => {}),
    ).toThrow();
  });

  it('removing one role keeps the permissions granted by the other', async () => {
    const p1 = await createPermission('keep');
    const p2 = await createPermission('drop');
    const roleA = await createRole(`A1G_KEEP_${suffix}`, [p1.id]);
    const roleB = await createRole(`A1G_DROP_${suffix}`, [p2.id]);

    const actor = await createUser('actor', [rolesByName.SUPERADMIN.id]);
    const user = await createUser('removal', [roleA.id, roleB.id]);

    await AdminService.removeUserRole(user.id, roleB.id, actor.id, {
      roles: ['SUPERADMIN'],
    });

    const req = await authenticateToken(await tokenFor(user.id));
    expect(req.user.roles).toEqual([roleA.name]);
    expect(req.user.permissions).toEqual([p1.name]);
    expect(req.user.permissions).not.toContain(p2.name);
  });

  it('does not lose either capability across a refresh-token rotation', async () => {
    const user = await createUser('refresh', [
      rolesByName.SUPERADMIN.id,
      rolesByName.TEACHER.id,
    ]);

    const refreshToken = await generateRefreshToken({ userId: user.id });
    await prisma.refreshToken.create({
      data: {
        id: randomUUID(),
        tokenHash: hashToken(refreshToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        ipAddress: '127.0.0.1',
        fingerprint: 'a1g-fingerprint',
        rememberMe: false,
      },
    });

    const deviceInfo = {
      ip: '127.0.0.1',
      ua: 'vitest',
      fingerprint: 'a1g-fingerprint',
    };

    const rotated = await AuthService.refresh(refreshToken, deviceInfo);
    expect(rotated.user.roles.sort()).toEqual(['SUPERADMIN', 'TEACHER']);

    const req = await authenticateToken(rotated.accessToken);
    expect(req.user.roles.sort()).toEqual(['SUPERADMIN', 'TEACHER']);
    expect(() => authorize('TEACHER')(req, {}, () => {})).not.toThrow();
    expect(() => authorize('SUPERADMIN')(req, {}, () => {})).not.toThrow();

    // Access-only refresh must keep the same role set as well.
    const accessOnly = await AuthService.refreshAccessOnly(
      rotated.refreshToken,
      deviceInfo,
    );
    const accessOnlyReq = await authenticateToken(accessOnly.accessToken);
    expect(accessOnlyReq.user.roles.sort()).toEqual(['SUPERADMIN', 'TEACHER']);
  });

  it('blocks an ordinary user from granting itself SUPERADMIN or TEACHER', async () => {
    const app = express();
    app.use(express.json());
    app.use('/admin', adminRouter);
    app.use((err, _req, res, _next) => {
      res.status(err.statusCode || 500).json({ message: err.message });
    });

    const user = await createUser('selfgrant', [rolesByName.USER.id]);
    const token = await tokenFor(user.id);

    for (const roleId of [rolesByName.SUPERADMIN.id, rolesByName.TEACHER.id]) {
      const res = await request(app)
        .post(`/admin/users/${user.id}/roles`)
        .set('Authorization', `Bearer ${token}`)
        .send({ roleId });

      expect(res.status).toBe(403);
    }

    expect(await readRoles(user.id)).toEqual(['USER']);
  });

  it('blocks an ADMIN from granting TEACHER or SUPERADMIN', async () => {
    const app = express();
    app.use(express.json());
    app.use('/admin', adminRouter);
    app.use((err, _req, res, _next) => {
      res.status(err.statusCode || 500).json({ message: err.message });
    });

    const admin = await createUser('admin', [rolesByName.ADMIN.id]);
    const token = await tokenFor(admin.id);

    for (const roleId of [rolesByName.SUPERADMIN.id, rolesByName.TEACHER.id]) {
      const res = await request(app)
        .post(`/admin/users/${admin.id}/roles`)
        .set('Authorization', `Bearer ${token}`)
        .send({ roleId });

      expect(res.status).toBe(403);
    }

    expect(await readRoles(admin.id)).toEqual(['ADMIN']);
  });

  it('lets a SUPERADMIN add TEACHER without touching existing roles', async () => {
    const app = express();
    app.use(express.json());
    app.use('/admin', adminRouter);
    app.use((err, _req, res, _next) => {
      res.status(err.statusCode || 500).json({ message: err.message });
    });

    const actor = await createUser('grantor', [rolesByName.SUPERADMIN.id]);
    const target = await createUser('granted', [rolesByName.SUPERADMIN.id]);

    const res = await request(app)
      .post(`/admin/users/${target.id}/roles`)
      .set('Authorization', `Bearer ${await tokenFor(actor.id)}`)
      .send({ roleId: rolesByName.TEACHER.id });

    expect(res.status).toBe(200);
    expect(await readRoles(target.id)).toEqual(['SUPERADMIN', 'TEACHER']);
  });

  it('owner bootstrap assigns TEACHER without another approver and is idempotent', async () => {
    const owner = await createUser('owner', [rolesByName.SUPERADMIN.id]);

    const runBootstrap = () =>
      spawnSync(
        process.execPath,
        [
          path.join(process.cwd(), 'scripts/assign-role.js'),
          '--email',
          owner.email,
          '--role',
          'TEACHER',
        ],
        { cwd: process.cwd(), env: process.env, encoding: 'utf8' },
      );

    const first = runBootstrap();
    expect(first.status, first.stderr).toBe(0);

    const second = runBootstrap();
    expect(second.status, second.stderr).toBe(0);
    expect(second.stdout).toMatch(/Already assigned/);

    expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);

    const duplicates = await prisma.userRoleAssignment.count({
      where: { userId: owner.id, roleId: rolesByName.TEACHER.id },
    });
    expect(duplicates).toBe(1);
  });

  it('refuses to bootstrap an unspecified account', async () => {
    const result = spawnSync(
      process.execPath,
      [path.join(process.cwd(), 'scripts/assign-role.js')],
      { cwd: process.cwd(), env: process.env, encoding: 'utf8' },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/must be supplied explicitly/);
  });
});
