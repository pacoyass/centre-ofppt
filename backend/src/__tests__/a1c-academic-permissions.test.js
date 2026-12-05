import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import 'dotenv/config';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ACADEMIC_OPERATION_PERMISSIONS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLES,
} from '../../prisma/role-catalogue.js';

/**
 * A-1-c / A-1-d / B-3: the owner-approved MVP academic permission policy.
 *
 * Exercised against the project's real PostgreSQL database (an isolated test
 * database when `DATABASE_URL` points at one) with no Prisma mocks. Every
 * fixture this suite creates is removed in afterAll; pre-existing rows are
 * never deleted by the suite.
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

/** The 12 approved academic keys, in catalogue order. */
const ACADEMIC_PERMISSIONS = [
  'classes:read',
  'classes:write',
  'students:read',
  'students:write',
  'enrollments:read',
  'enrollments:write',
  'assessments:read',
  'assessments:write',
  'grading:read',
  'grading:write',
  'appeals:read',
  'appeals:write',
];

/** The 19 platform/account permissions that remain after the commercial cleanup. */
const PLATFORM_PERMISSIONS = [
  'users:read',
  'users:write',
  'users:delete',
  'roles:read',
  'roles:write',
  'roles:delete',
  'permissions:read',
  'permissions:write',
  'permissions:delete',
  'permissions:assign',
  'audit-logs:read',
  'invitations:read',
  'invitations:write',
  'security:read',
  'security:write',
  'profile:read',
  'profile:write',
  'settings:read',
  'settings:write',
];

const ADMIN_PERMISSIONS = [
  'audit-logs:read',
  'invitations:read',
  'invitations:write',
  'profile:read',
  'profile:write',
  'roles:read',
  'settings:read',
  'users:delete',
  'users:read',
  'users:write',
];

const USER_PERMISSIONS = ['profile:read', 'profile:write', 'settings:read'];

/**
 * Phase 5.3: the only platform permissions a professor holds, so that student
 * account provisioning is not restricted to SUPERADMIN. This supersedes the
 * A-1-c assertion that TEACHER had no platform permission at all.
 */
const TEACHER_INVITATION_PERMISSIONS = [
  'invitations:read',
  'invitations:write',
];

describe.skipIf(!dbUp)(
  'A-1-c academic permission policy (real PostgreSQL)',
  () => {
    const suffix = randomUUID().slice(0, 8);
    const sentinelRoleName = `A1C Sentinel ${suffix}`;
    const sentinelDescription = `sentinel description ${suffix}`;

    let prisma;

    function runSeed(env = {}) {
      return spawnSync(
        process.execPath,
        [path.join(process.cwd(), 'prisma/seed-roles.js')],
        {
          cwd: process.cwd(),
          env: { ...process.env, ...env },
          encoding: 'utf8',
        },
      );
    }

    async function permissionsOf(roleName) {
      const rows = await prisma.rolePermission.findMany({
        where: { role: { name: roleName } },
        include: { permission: { select: { name: true } } },
      });
      return rows.map((row) => row.permission.name).sort();
    }

    async function snapshot() {
      const [roles, permissions, grants, assignments, users] =
        await Promise.all([
          prisma.userRole.count(),
          prisma.permission.count(),
          prisma.rolePermission.count(),
          prisma.userRoleAssignment.findMany({
            select: { userId: true, roleId: true },
          }),
          prisma.user.count(),
        ]);

      return {
        roles,
        permissions,
        grants,
        users,
        assignments: assignments
          .map((assignment) => `${assignment.userId}:${assignment.roleId}`)
          .sort(),
      };
    }

    beforeAll(async () => {
      prisma = (await import('../core/config/prisma.js')).default;

      // The catalogue must be applied before the assertions; a fresh isolated
      // database needs this run, an already-seeded one is a no-op.
      const applied = runSeed();
      expect(applied.status, applied.stderr).toBe(0);
    });

    afterAll(async () => {
      if (!dbUp) return;
      await prisma.userRole
        .deleteMany({ where: { name: { startsWith: 'A1C Sentinel ' } } })
        .catch(() => {});
      await prisma.$disconnect();
    });

    it('catalogues exactly the 12 academic permissions, once each', async () => {
      const permissions = await prisma.permission.findMany({
        select: { name: true },
        orderBy: { name: 'asc' },
      });
      const names = permissions.map((permission) => permission.name);

      const academic = names.filter((name) =>
        ACADEMIC_PERMISSIONS.includes(name),
      );
      expect(academic.sort()).toEqual([...ACADEMIC_PERMISSIONS].sort());

      const duplicates = names.filter(
        (name, index) => names.indexOf(name) !== index,
      );
      expect(duplicates).toEqual([]);

      expect(names).toHaveLength(31);
    });

    it('introduces no academic permission beyond the approved 12', async () => {
      const names = (
        await prisma.permission.findMany({ select: { name: true } })
      ).map((permission) => permission.name);

      expect([...names].sort()).toEqual(
        [...PLATFORM_PERMISSIONS, ...ACADEMIC_PERMISSIONS].sort(),
      );

      const academicKeys = names.filter(
        (name) => !PLATFORM_PERMISSIONS.includes(name),
      );
      expect(academicKeys.sort()).toEqual([...ACADEMIC_PERMISSIONS].sort());

      // Explicitly rejected by the approved policy.
      for (const rejected of [
        'dashboard:read',
        'imports:read',
        'imports:write',
        'results:read',
      ]) {
        expect(names).not.toContain(rejected);
      }
    });

    it('grants TEACHER all 12 academic permissions', async () => {
      const granted = await permissionsOf('TEACHER');

      expect(
        granted.filter((name) => ACADEMIC_PERMISSIONS.includes(name)),
      ).toEqual([...ACADEMIC_PERMISSIONS].sort());
    });

    it('grants TEACHER only the student-provisioning platform permissions', async () => {
      const granted = await permissionsOf('TEACHER');
      const platformGranted = granted.filter((name) =>
        PLATFORM_PERMISSIONS.includes(name),
      );

      // Phase 5.3: the professor may issue student invitations and nothing else
      // from the platform set.
      expect(platformGranted).toEqual(
        [...TEACHER_INVITATION_PERMISSIONS].sort(),
      );
      expect(granted).toHaveLength(14);

      for (const forbidden of [
        'users:read',
        'users:write',
        'users:delete',
        'roles:read',
        'permissions:assign',
        'audit-logs:read',
        'security:write',
        'settings:read',
      ]) {
        expect(granted).not.toContain(forbidden);
      }
    });

    it('leaves ADMIN grants unchanged', async () => {
      expect(await permissionsOf('ADMIN')).toEqual(
        [...ADMIN_PERMISSIONS].sort(),
      );
    });

    it('leaves USER grants unchanged', async () => {
      expect(await permissionsOf('USER')).toEqual([...USER_PERMISSIONS].sort());
    });

    it('keeps SUPERADMIN on its ALL-permissions rule', async () => {
      const total = await prisma.permission.count();
      expect(total).toBe(31);
      expect(await permissionsOf('SUPERADMIN')).toHaveLength(total);
    });

    it('is idempotent on re-run', async () => {
      const before = await snapshot();

      const second = runSeed();
      expect(second.status, second.stderr).toBe(0);
      expect(second.stdout).toMatch(/Nothing to do|already present/);
      expect(second.stdout).toMatch(/0 to create/);

      expect(await snapshot()).toEqual(before);
    });

    it('does not modify existing users or role assignments', async () => {
      const before = await snapshot();

      expect(runSeed().status).toBe(0);

      const after = await snapshot();
      expect(after.users).toBe(before.users);
      expect(after.assignments).toEqual(before.assignments);
    });

    it('refreshes only the TEACHER description, leaving other roles alone', async () => {
      const teacher = await prisma.userRole.findUnique({
        where: { name: 'TEACHER' },
        select: { id: true, description: true },
      });
      const canonical = ROLES.find((role) => role.name === 'TEACHER');

      // A non-whitelisted role must survive the seed untouched.
      const sentinel = await prisma.userRole.create({
        data: {
          name: sentinelRoleName,
          description: sentinelDescription,
          isSystem: false,
        },
        select: { id: true },
      });

      // Simulate a stale TEACHER description from an earlier release.
      await prisma.userRole.update({
        where: { id: teacher.id },
        data: { description: 'stale description' },
      });

      const result = runSeed();
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/description\(s\) refreshed/);

      const refreshed = await prisma.userRole.findUnique({
        where: { id: teacher.id },
        select: { id: true, description: true, name: true, isSystem: true },
      });
      expect(refreshed.description).toBe(canonical.description);
      expect(refreshed.name).toBe('TEACHER');
      expect(refreshed.isSystem).toBe(true);

      const untouched = await prisma.userRole.findUnique({
        where: { id: sentinel.id },
        select: { description: true },
      });
      expect(untouched.description).toBe(sentinelDescription);

      // The refresh replaced the stale text with the canonical text.
      expect(canonical.description).not.toBe('stale description');
      expect(refreshed.id).toBe(teacher.id);
    });

    it('maps publish-results to assessments:write (A-1-d)', () => {
      expect(ACADEMIC_OPERATION_PERMISSIONS.publishResults).toBe(
        'assessments:write',
      );
      expect(ROLE_PERMISSIONS.TEACHER).toContain(
        ACADEMIC_OPERATION_PERMISSIONS.publishResults,
      );
      const catalogued = PERMISSIONS.map(
        (permission) => `${permission.resource}:${permission.action}`,
      );
      expect(catalogued).toContain('assessments:write');
      expect(catalogued).not.toContain('results:write');
    });

    it('maps appeal decisions to appeals:write without a grading gate (B-3)', () => {
      expect(ACADEMIC_OPERATION_PERMISSIONS.decideAppeal).toBe('appeals:write');

      // The decision is not a mark edit, so it must not reuse grading:write.
      expect(ACADEMIC_OPERATION_PERMISSIONS.decideAppeal).not.toBe(
        ACADEMIC_OPERATION_PERMISSIONS.overrideGrade,
      );

      // Editing marks stays a separate permission.
      expect(ACADEMIC_OPERATION_PERMISSIONS.overrideGrade).toBe(
        'grading:write',
      );
      expect(ROLE_PERMISSIONS.TEACHER).toContain('grading:write');
    });

    it('declares a TEACHER grant list that matches the catalogue', async () => {
      const catalogued = PERMISSIONS.map(
        (permission) => `${permission.resource}:${permission.action}`,
      );

      for (const name of ROLE_PERMISSIONS.TEACHER) {
        expect(catalogued).toContain(name);
      }
      expect([...ROLE_PERMISSIONS.TEACHER].sort()).toEqual(
        [...ACADEMIC_PERMISSIONS, ...TEACHER_INVITATION_PERMISSIONS].sort(),
      );
      expect(new Set(ROLE_PERMISSIONS.TEACHER).size).toBe(14);

      // Applied state equals the declared state.
      expect(await permissionsOf('TEACHER')).toEqual(
        [...ROLE_PERMISSIONS.TEACHER].sort(),
      );
    });
  },
);
