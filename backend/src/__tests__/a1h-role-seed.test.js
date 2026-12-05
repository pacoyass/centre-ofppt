import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import 'dotenv/config';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * A-1-h: production-safe role seed + owner bootstrap, exercised against the
 * project's real PostgreSQL database. No Prisma mocks, no in-memory stand-in.
 *
 * Every fixture uses a random suffix and is removed in afterAll; pre-existing
 * rows are never modified or deleted by the suite itself.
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
const DEMO_EMAILS = [
  'superadmin@example.com',
  'admin@example.com',
  'user@example.com',
];

/**
 * A-1-h creation mode writes an audit marker that the historical guard reads
 * back. Two environment facts therefore decide whether the creation-mode tests
 * can run at all, and they are asserted rather than assumed:
 *
 * - `A1H_DISPOSABLE_DB=1` declares the database throwaway. Only then may the
 *   suite install the temporary audit-failure trigger, which is a schema
 *   change and must never touch a real database.
 */
const DISPOSABLE_DB = process.env.A1H_DISPOSABLE_DB === '1';
const BOOTSTRAP_CONTEXT = 'owner_bootstrap_create';
const BOOTSTRAP_PASSWORD = 'A1hBootstrap1!';

/** Open one short-lived raw connection. Used for SQL Prisma cannot express. */
async function rawQuery(text, params = []) {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  try {
    return await client.query(text, params);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * The creation mode refuses to run once a SUPERADMIN assignment or a
 * `owner_bootstrap_create` marker exists. That makes the host database's
 * current state part of the test precondition, so it is probed once, before
 * the tests are declared, and every creation test is skipped when the guard
 * would fire for an unrelated reason. A probe failure skips (fails closed).
 */
async function probeCreationEligibility() {
  if (!dbUp) return { superadminPresent: true, markerPresent: true };

  try {
    const superadmin = await rawQuery(
      `SELECT 1 FROM "user_role_assignments" a
         JOIN "user_roles" r ON r."id" = a."roleId"
        WHERE r."name" = 'SUPERADMIN'
        LIMIT 1`,
    );
    const markers = await rawQuery(
      `SELECT 1 FROM "audit_logs" WHERE "details"->>'context' = $1 LIMIT 1`,
      [BOOTSTRAP_CONTEXT],
    );

    return {
      superadminPresent: superadmin.rowCount > 0,
      markerPresent: markers.rowCount > 0,
    };
  } catch {
    return { superadminPresent: true, markerPresent: true };
  }
}

const eligibility = await probeCreationEligibility();
const mayCreateAccount =
  dbUp && !eligibility.superadminPresent && !eligibility.markerPresent;

/** Delete only the bootstrap audit rows this suite's own accounts produced. */
function deleteBootstrapMarkers(targetUserIds) {
  if (targetUserIds.length === 0) return Promise.resolve();

  return rawQuery(
    `DELETE FROM "audit_logs"
      WHERE "details"->>'context' = $1
        AND "details"->>'targetUserId' = ANY($2::text[])`,
    [BOOTSTRAP_CONTEXT, targetUserIds],
  );
}

describe.skipIf(!dbUp)(
  'A-1-h role seed and bootstrap (real PostgreSQL)',
  () => {
    const suffix = randomUUID().slice(0, 8);
    const userIds = [];

    let prisma;
    let rolesByName;

    function runSeed(args = [], env = {}) {
      return spawnSync(
        process.execPath,
        [path.join(process.cwd(), 'prisma/seed-roles.js'), ...args],
        {
          cwd: process.cwd(),
          env: { ...process.env, ...env },
          encoding: 'utf8',
        },
      );
    }

    function runBootstrap({ email, role, extraArgs = [], env = {} }) {
      const args = [path.join(process.cwd(), 'scripts/assign-role.js')];
      if (email) args.push('--email', email);
      if (role) args.push('--role', role);
      args.push(...extraArgs);

      return spawnSync(process.execPath, args, {
        cwd: process.cwd(),
        env: { ...process.env, ...env },
        encoding: 'utf8',
      });
    }

    function runCreate({
      email,
      password = BOOTSTRAP_PASSWORD,
      extraArgs = [],
      env = {},
    } = {}) {
      const args = [
        path.join(process.cwd(), 'scripts/assign-role.js'),
        '--create-account',
        '--confirm-bootstrap',
        '--password-stdin',
      ];
      if (email) args.push('--email', email);
      args.push(...extraArgs);

      return spawnSync(process.execPath, args, {
        cwd: process.cwd(),
        env: { ...process.env, ...env },
        encoding: 'utf8',
        input: password,
      });
    }

    /**
     * Launch the creation CLI without waiting, so two invocations can contend
     * for the advisory lock at the same time.
     */
    function runCreateAsync({ email, password = BOOTSTRAP_PASSWORD }) {
      return new Promise((resolve) => {
        const child = spawn(
          process.execPath,
          [
            path.join(process.cwd(), 'scripts/assign-role.js'),
            '--create-account',
            '--confirm-bootstrap',
            '--password-stdin',
            '--email',
            email,
          ],
          { cwd: process.cwd(), env: process.env },
        );

        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk;
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk;
        });
        child.on('close', (status) => resolve({ status, stdout, stderr }));
        child.stdin.end(password);
      });
    }

    /** Remove one bootstrapped account and its marker so the next test is clean. */
    async function cleanupBootstrap(user) {
      if (!user) return;
      await deleteBootstrapMarkers([user.id]);
      if (user.email) {
        await prisma.auditLog.deleteMany({ where: { userId: user.id } });
        await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
        await prisma.user.deleteMany({ where: { email: user.email } });
      }
    }

    async function createUser(tag, roleIdsToAssign = []) {
      const user = await prisma.user.create({
        data: {
          email: `a1h-${tag}-${suffix}@test.invalid`,
          name: `A1H ${tag}`,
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
      const assignments = await prisma.userRoleAssignment.findMany({
        where: { userId },
        include: { role: { select: { name: true } } },
      });
      return assignments.map((assignment) => assignment.role.name).sort();
    }

    async function snapshot() {
      const [roles, permissions, grants, assignments, users, demos] =
        await Promise.all([
          prisma.userRole.findMany({
            select: { id: true, name: true, isSystem: true },
            orderBy: { name: 'asc' },
          }),
          prisma.permission.findMany({
            select: { id: true, name: true },
            orderBy: { name: 'asc' },
          }),
          prisma.rolePermission.findMany({
            select: { roleId: true, permissionId: true },
          }),
          prisma.userRoleAssignment.findMany({
            select: { userId: true, roleId: true },
          }),
          prisma.user.count(),
          prisma.user.count({ where: { email: { in: DEMO_EMAILS } } }),
        ]);

      return {
        roles,
        permissions,
        grants: grants
          .map((grant) => `${grant.roleId}:${grant.permissionId}`)
          .sort(),
        assignments: assignments
          .map((assignment) => `${assignment.userId}:${assignment.roleId}`)
          .sort(),
        users,
        demoAccounts: demos,
      };
    }

    beforeAll(async () => {
      prisma = (await import('../core/config/prisma.js')).default;

      // The catalogue must be applied before the assertions; a fresh database
      // needs this run, an already-seeded one is a no-op. Without it this suite
      // asserted against zero roles and failed on a freshly migrated database.
      const applied = runSeed();
      expect(applied.status, applied.stderr).toBe(0);

      const roles = await prisma.userRole.findMany();
      rolesByName = Object.fromEntries(roles.map((role) => [role.name, role]));

      expect(rolesByName.USER).toBeTruthy();
      expect(rolesByName.SUPERADMIN).toBeTruthy();
      expect(rolesByName.TEACHER).toBeTruthy();
    });

    afterAll(async () => {
      if (!dbUp) return;
      // Bootstrap rows carry `userId: null`, so they escape the delete below and
      // must be removed by the `targetUserId` recorded in their details.
      await deleteBootstrapMarkers(userIds).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.refreshToken.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    });

    // ---------------------------------------------------------------------
    // A-1-h §7B — one-time account creation.
    //
    // Declared first: every test below that needs a bootstrappable database
    // mutates the fixture set, so the creation-mode assertions must run before
    // any later test installs a SUPERADMIN. Each creation test cleans up the
    // account and the marker row it created.
    // ---------------------------------------------------------------------

    it.skipIf(!mayCreateAccount)(
      'creates exactly one active SUPERADMIN + TEACHER account and one audit marker',
      async () => {
        const email = `a1h-boot-${suffix}@test.invalid`;

        const result = runCreate({ email });
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout).toMatch(/Created account/);
        expect(result.stdout).toContain(BOOTSTRAP_CONTEXT);

        const created = await prisma.user.findUnique({
          where: { email },
          include: { roleAssignments: { include: { role: true } } },
        });
        expect(created).toBeTruthy();
        userIds.push(created.id);

        expect(created.isActive).toBe(true);
        expect(created.emailVerified).toBeNull();
        expect(created.deletedAt).toBeNull();
        // A hash, never the submitted value.
        expect(created.password).not.toBe(BOOTSTRAP_PASSWORD);
        expect(created.password.startsWith('$argon2')).toBe(true);

        expect(created.roleAssignments.map((a) => a.role.name).sort()).toEqual([
          'SUPERADMIN',
          'TEACHER',
        ]);
        expect(
          created.roleAssignments.every((a) => a.assignedById === null),
        ).toBe(true);

        const markers = await rawQuery(
          `SELECT "userId", "action", "details" FROM "audit_logs"
            WHERE "details"->>'context' = $1
              AND "details"->>'targetUserId' = $2`,
          [BOOTSTRAP_CONTEXT, created.id],
        );
        expect(markers.rowCount).toBe(1);
        expect(markers.rows[0].userId).toBeNull();
        expect(markers.rows[0].action).toBe('UPDATE_ROLE');
        expect(markers.rows[0].details.roles).toEqual([
          'SUPERADMIN',
          'TEACHER',
        ]);
        expect(markers.rows[0].details.bootstrapId).toMatch(/^[0-9a-f-]{36}$/);

        await cleanupBootstrap(created);
      },
    );

    it('rejects malformed creation invocations before any write', async () => {
      const email = `a1h-boot-invalid-${suffix}@test.invalid`;

      const withRole = runCreate({
        email,
        extraArgs: ['--role', 'SUPERADMIN'],
      });
      expect(withRole.status).toBe(1);
      expect(withRole.stderr).toMatch(
        /--role is not accepted with --create-account/,
      );

      const withDryRun = runCreate({ email, extraArgs: ['--dry-run'] });
      expect(withDryRun.status).toBe(1);
      expect(withDryRun.stderr).toMatch(/--dry-run is not accepted/);

      const withPasswordArg = runCreate({
        email,
        extraArgs: ['--password', 'Sup3rSecret!'],
      });
      expect(withPasswordArg.status).toBe(1);
      expect(withPasswordArg.stderr).toMatch(/Unknown argument/);
      // The value must never reach stderr.
      expect(withPasswordArg.stderr).not.toContain('Sup3rSecret!');

      const shortPassword = runCreate({ email, password: 'Abc1!' });
      expect(shortPassword.status).toBe(1);
      expect(shortPassword.stderr).toMatch(/at least 12 characters/);

      const weakPassword = runCreate({ email, password: 'alllowercase1!' });
      expect(weakPassword.status).toBe(1);
      expect(weakPassword.stderr).toMatch(/uppercase/);

      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    });

    it('rejects creation when a SUPERADMIN assignment already exists', async () => {
      const owner = await createUser('bootstrap-blocked', [
        rolesByName.SUPERADMIN.id,
      ]);
      const email = `a1h-boot-blocked-${suffix}@test.invalid`;

      const result = runCreate({ email });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /SUPERADMIN role assignment already exists/,
      );
      expect(await prisma.user.findUnique({ where: { email } })).toBeNull();

      await prisma.user.deleteMany({ where: { id: owner.id } });
    });

    it.skipIf(!mayCreateAccount)(
      'rejects creation on the historical marker alone, with no SUPERADMIN left',
      async () => {
        const sentinel = await createUser('marker-sentinel');

        await prisma.auditLog.create({
          data: {
            userId: null,
            action: 'UPDATE_ROLE',
            details: {
              context: BOOTSTRAP_CONTEXT,
              bootstrapId: randomUUID(),
              targetUserId: sentinel.id,
              targetUserEmail: sentinel.email,
              roles: ['SUPERADMIN', 'TEACHER'],
              accountCreated: true,
              actor: 'cli',
            },
          },
        });

        // The premise: nothing but the marker can block this run.
        expect(
          await prisma.userRoleAssignment.count({
            where: { role: { name: 'SUPERADMIN' } },
          }),
        ).toBe(0);

        const email = `a1h-boot-marker-${suffix}@test.invalid`;
        const result = runCreate({ email });

        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/previous bootstrap is recorded/);
        expect(await prisma.user.findUnique({ where: { email } })).toBeNull();

        await deleteBootstrapMarkers([sentinel.id]);
        await prisma.user.deleteMany({ where: { id: sentinel.id } });
      },
    );

    it.skipIf(!mayCreateAccount)(
      'allows exactly one of two concurrent bootstrap attempts to succeed',
      async () => {
        const emailA = `a1h-boot-race-a-${suffix}@test.invalid`;
        const emailB = `a1h-boot-race-b-${suffix}@test.invalid`;

        const results = await Promise.all([
          runCreateAsync({ email: emailA }),
          runCreateAsync({ email: emailB }),
        ]);

        expect(results.filter((r) => r.status === 0)).toHaveLength(1);
        expect(results.filter((r) => r.status !== 0)).toHaveLength(1);

        expect(
          await prisma.userRoleAssignment.count({
            where: { role: { name: 'SUPERADMIN' } },
          }),
        ).toBe(1);

        const created = await prisma.user.findFirst({
          where: { email: { in: [emailA, emailB] } },
        });
        expect(created).toBeTruthy();
        userIds.push(created.id);
        await cleanupBootstrap(created);
      },
    );

    it.skipIf(!mayCreateAccount || !DISPOSABLE_DB)(
      'rolls back the account, both assignments and the audit row when the audit write fails',
      async () => {
        // A temporary trigger is the only way to make the audit insert fail
        // from outside the process. It is a schema change, so it is confined to
        // a database the operator explicitly declared disposable.
        await rawQuery(`
          CREATE OR REPLACE FUNCTION a1h_block_audit_insert() RETURNS trigger AS $$
          BEGIN
            RAISE EXCEPTION 'a1h test: audit insert blocked';
          END;
          $$ LANGUAGE plpgsql;
        `);
        await rawQuery(`
          CREATE TRIGGER a1h_block_audit_insert
            BEFORE INSERT ON "audit_logs"
            FOR EACH ROW EXECUTE FUNCTION a1h_block_audit_insert();
        `);

        const email = `a1h-boot-auditfail-${suffix}@test.invalid`;
        let result;

        try {
          result = runCreate({ email });
        } finally {
          await rawQuery(
            'DROP TRIGGER IF EXISTS a1h_block_audit_insert ON "audit_logs"',
          );
          await rawQuery('DROP FUNCTION IF EXISTS a1h_block_audit_insert()');
        }

        expect(result.status).toBe(1);

        // Full rollback: no account, no assignments, no marker.
        expect(await prisma.user.findUnique({ where: { email } })).toBeNull();

        const remaining = await prisma.user.count({
          where: { email: { startsWith: 'a1h-boot-auditfail-' } },
        });
        expect(remaining).toBe(0);

        const markers = await rawQuery(
          `SELECT COUNT(*)::int AS count FROM "audit_logs"
            WHERE "details"->>'context' = $1`,
          [BOOTSTRAP_CONTEXT],
        );
        expect(markers.rows[0].count).toBe(0);
      },
    );

    // Must stay last in the creation block: it deliberately installs a
    // SUPERADMIN fixture and removes it again so the rest of the suite is
    // unaffected.
    it('leaves the legacy additive role-assignment mode unchanged', async () => {
      const absent = `a1h-boot-legacy-${suffix}@test.invalid`;

      const notFound = runBootstrap({ email: absent, role: 'TEACHER' });
      expect(notFound.status).toBe(1);
      expect(notFound.stderr).toMatch(/No account found/);
      expect(
        await prisma.user.findUnique({ where: { email: absent } }),
      ).toBeNull();

      const owner = await createUser('legacy-mode', [rolesByName.TEACHER.id]);

      const added = runBootstrap({ email: owner.email, role: 'SUPERADMIN' });
      expect(added.status, added.stderr).toBe(0);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);

      const repeated = runBootstrap({ email: owner.email, role: 'SUPERADMIN' });
      expect(repeated.status, repeated.stderr).toBe(0);
      expect(repeated.stdout).toMatch(/Already assigned/);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);

      await prisma.auditLog.deleteMany({ where: { userId: owner.id } });
      await prisma.user.deleteMany({ where: { id: owner.id } });
    });

    it('runs twice without creating duplicate roles', async () => {
      const rolesBefore = await prisma.userRole.count();

      const first = runSeed();
      expect(first.status, first.stderr).toBe(0);

      const second = runSeed();
      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toMatch(/Nothing to do|already present/);

      expect(await prisma.userRole.count()).toBe(rolesBefore);
      expect(await prisma.userRole.count({ where: { name: 'TEACHER' } })).toBe(
        1,
      );
    });

    it('leaves existing role ids, permissions and grants unchanged', async () => {
      const before = await snapshot();

      expect(runSeed().status).toBe(0);
      expect(runSeed().status).toBe(0);

      const after = await snapshot();

      expect(after.roles).toEqual(before.roles);
      expect(after.permissions).toEqual(before.permissions);
      expect(after.grants).toEqual(before.grants);
    });

    it('leaves every existing user-role assignment unchanged', async () => {
      const before = await snapshot();

      expect(runSeed().status).toBe(0);

      const after = await snapshot();
      expect(after.assignments).toEqual(before.assignments);
    });

    it('creates no accounts and no credentials', async () => {
      const before = await snapshot();

      expect(runSeed().status).toBe(0);

      const after = await snapshot();
      expect(after.users).toBe(before.users);
      expect(after.demoAccounts).toBe(before.demoAccounts);
    });

    it('does not grant SUPERADMIN to an arbitrary account', async () => {
      const plainUser = await createUser('plain', [rolesByName.USER.id]);

      expect(runSeed().status).toBe(0);

      expect(await readRoles(plainUser.id)).toEqual(['USER']);
    });

    it('fails safely when DATABASE_URL is missing', async () => {
      const before = await snapshot();

      const result = runSeed([], { DATABASE_URL: '' });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/DATABASE_URL is not set/);
      expect(await snapshot()).toEqual(before);
    });

    it('rejects unknown arguments without writing', async () => {
      const before = await snapshot();

      const result = runSeed(['--force']);

      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/Unknown argument/);
      expect(await snapshot()).toEqual(before);
    });

    it('adds TEACHER to an existing SUPERADMIN without replacing it', async () => {
      const owner = await createUser('owner', [rolesByName.SUPERADMIN.id]);

      const result = runBootstrap({ email: owner.email, role: 'TEACHER' });

      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/Assigned TEACHER/);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);
    });

    it('is idempotent when the owner assignment is repeated', async () => {
      const owner = await createUser('repeat', [rolesByName.SUPERADMIN.id]);

      expect(runBootstrap({ email: owner.email, role: 'TEACHER' }).status).toBe(
        0,
      );
      const second = runBootstrap({ email: owner.email, role: 'TEACHER' });

      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toMatch(/Already assigned/);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);
      expect(
        await prisma.userRoleAssignment.count({
          where: { userId: owner.id, roleId: rolesByName.TEACHER.id },
        }),
      ).toBe(1);
    });

    it('never silently replaces existing assignments', async () => {
      const owner = await createUser('replace', [
        rolesByName.SUPERADMIN.id,
        rolesByName.TEACHER.id,
      ]);

      const result = runBootstrap({ email: owner.email, role: 'SUPERADMIN' });

      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/Already assigned/);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN', 'TEACHER']);
    });

    it('previews a bootstrap with --dry-run without writing', async () => {
      const user = await createUser('dryrun', [rolesByName.USER.id]);

      const result = runBootstrap({
        email: user.email,
        role: 'ADMIN',
        extraArgs: ['--dry-run'],
      });

      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/Would add ADMIN/);
      expect(await readRoles(user.id)).toEqual(['USER']);
    });

    it('refuses conflicting bootstrap configuration', async () => {
      const owner = await createUser('conflict', [rolesByName.SUPERADMIN.id]);

      const result = runBootstrap({
        email: owner.email,
        role: 'TEACHER',
        env: { ROLE_BOOTSTRAP_EMAIL: 'someone-else@test.invalid' },
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Conflicting email configuration/);
      expect(await readRoles(owner.id)).toEqual(['SUPERADMIN']);
    });

    it('requires an explicit account and role', async () => {
      const noEmail = runBootstrap({
        env: { ROLE_BOOTSTRAP_EMAIL: '', ROLE_BOOTSTRAP_ROLE: '' },
      });
      expect(noEmail.status).toBe(1);
      expect(noEmail.stderr).toMatch(/email must be supplied explicitly/);

      const owner = await createUser('norole');
      const noRole = runBootstrap({
        email: owner.email,
        env: { ROLE_BOOTSTRAP_ROLE: '' },
      });

      expect(noRole.status).toBe(1);
      expect(noRole.stderr).toMatch(/role must be supplied explicitly/);
      expect(await readRoles(owner.id)).toEqual([]);
    });
  },
);
