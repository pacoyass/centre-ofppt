/**
 * prisma/seed.js — LOCAL DEVELOPMENT ONLY.
 *
 * Refuses to run in production and requires ALLOW_DEMO_SEED=true, because it
 * creates demo accounts. Manual testing of the implemented features needs more
 * than roles, so this seed runs four ordered steps:
 *
 *   1. `seedRoleCatalogue()` — the same function `prisma/seed-roles.js` exposes
 *      as a CLI, so roles/permissions/grants are identical to the
 *      production-safe path (idempotent, create-only, never deletes).
 *   2. Demo staff accounts (SUPERADMIN / ADMIN / USER) at `@example.com`.
 *   3. ONE development TEACHER account, only when explicitly configured:
 *        DEMO_TEACHER_EMAIL + DEMO_TEACHER_PASSWORD (both, or neither).
 *      The password always comes from the environment — there is no default
 *      teacher password. An existing account is never rewritten; TEACHER is
 *      only added to it. An account that already holds SUPERADMIN is left alone
 *      (that combination is the owner bootstrap granted by `role:assign`).
 *   4. Academic fixtures for that teacher: one class plus three students with
 *      ACTIVE enrollments, written through the application's own
 *      `ClassService.createClass` and `provisionStudent` so they match exactly
 *      what the API produces (BR-1.2, BR-2.10, BR-2.14, BR-3.22). Steps 3 and 4
 *      are skipped together when no teacher is configured.
 *
 * Every step is idempotent and never deletes or overwrites existing data.
 *
 * The production path is `npm run seed:roles` (prisma/seed-roles.js), which
 * creates roles, permissions and grants only — no users, no credentials.
 * See docs/architecture/a1h_role_seed_bootstrap.md.
 *
 * Run:  ALLOW_DEMO_SEED=true node prisma/seed.js
 *       PowerShell: $env:ALLOW_DEMO_SEED='true'; node prisma/seed.js
 *
 * `npm run seed:demo` runs this file. `npm run seed:roles` runs the
 * production-safe role seed instead.
 *
 * The client is the Prisma ORM 7 singleton `src/core/config/prisma.js`.
 */

import crypto from 'node:crypto';

import prisma from '../src/core/config/prisma.js';
import { loadRoleAssignments } from '../src/core/security/role-assignment-loader.js';
import {
  generateTemporaryPassword,
  hashPassword,
} from '../src/core/utils/auth.js';
import { ClassService } from '../src/modules/academics/services/class.service.js';
import {
  generateStudentNumber,
  isStudentNumberCollision,
  MAX_STUDENT_NUMBER_ATTEMPTS,
  provisionStudent,
  STUDENT_ROLE_NAME,
} from '../src/modules/academics/services/student.service.js';
import { seedRoleCatalogue } from './role-catalogue.js';

// ---------------------------------------------------------------------------
// Demo users
// ---------------------------------------------------------------------------
// The default is a well-known demo value and this file cannot run in
// production (see the guards in main()). DEMO_PASSWORD overrides it so a
// developer can avoid the published value without editing this file.
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'Password123!';

async function seedDemoUsers() {
  console.log('[SEED] Creating demo user accounts...');

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const now = new Date();

  const roles = await prisma.userRole.findMany({
    where: { name: { in: ['SUPERADMIN', 'ADMIN', 'USER'] } },
  });
  const roleId = Object.fromEntries(roles.map((role) => [role.name, role.id]));

  const demoUsers = [
    {
      email: 'superadmin@example.com',
      name: 'Super Admin',
      role: 'SUPERADMIN',
    },
    { email: 'admin@example.com', name: 'System Admin', role: 'ADMIN' },
    { email: 'user@example.com', name: 'Regular User', role: 'USER' },
  ];

  for (const demoUser of demoUsers) {
    const assignedRoleId = roleId[demoUser.role];
    if (!assignedRoleId) {
      console.warn(`[SEED]   ⚠ No role found for ${demoUser.email} — skipping`);
      continue;
    }

    // The account and its profile are written inside one transaction, so they stay
    // all-or-nothing, and the profile is still created only when it is missing.
    const user = await prisma.$transaction(async (tx) => {
      const upserted = await tx.user.upsert({
        where: { email: demoUser.email },
        update: {
          password: passwordHash,
          isActive: true,
          emailVerified: now,
        },
        create: {
          email: demoUser.email,
          name: demoUser.name,
          password: passwordHash,
          isActive: true,
          emailVerified: now,
        },
      });

      // Ensure profile exists even for users that were only updated above
      const profileExists = await tx.profile.findUnique({
        where: { userId: upserted.id },
      });

      if (!profileExists) {
        await tx.profile.create({
          data: {
            userId: upserted.id,
            avatarUrl: `https://api.dicebear.com/7.x/avataaars/svg?seed=${demoUser.email}`,
          },
        });
      }

      return upserted;
    });

    // A-1-g: role membership lives in user_role_assignments (idempotent).
    // The composite unique (userId, roleId) makes a duplicate assignment
    // impossible, so create-only-if-absent is the whole behaviour.
    const existingAssignment = await prisma.userRoleAssignment.findUnique({
      where: {
        userId_roleId: { userId: user.id, roleId: assignedRoleId },
      },
    });

    if (!existingAssignment) {
      await prisma.userRoleAssignment.create({
        data: {
          userId: user.id,
          roleId: assignedRoleId,
        },
      });
    }

    console.log(`[SEED]   ✓ ${demoUser.email} (${demoUser.name})`);
  }

  console.log(`\n[SEED] 🔑 All demo accounts use password: ${DEMO_PASSWORD}`);
}

// ---------------------------------------------------------------------------
// Development teacher + academic fixtures
// ---------------------------------------------------------------------------
// Manual testing of the academic features needs a teacher, a class and some
// students. Both halves are explicit opt-in: without DEMO_TEACHER_EMAIL and
// DEMO_TEACHER_PASSWORD nothing below runs.
//
// Safety properties:
//   - no default teacher password: the credential is read from the environment
//     and the pair is all-or-nothing (a half-configured teacher aborts);
//   - an existing account is never rewritten — its password, roles and profile
//     are left alone, and TEACHER is only *added*;
//   - an account that already holds SUPERADMIN is refused, because
//     SUPERADMIN + TEACHER is the owner-bootstrap combination that only the
//     audited `npm run role:assign` may create;
//   - every fixture is idempotent: class by (teacherId, nameNormalized) per
//     BR-1.2, students by `users.email`, enrollments created only together with
//     their student by `provisionStudent`'s single transaction (BR-2.14).

const DEV_TEACHER_ROLE = 'TEACHER';
const DEV_TEACHER_EMAIL = (process.env.DEMO_TEACHER_EMAIL ?? '')
  .trim()
  .toLowerCase();
const DEV_TEACHER_PASSWORD = process.env.DEMO_TEACHER_PASSWORD ?? '';

const DEV_CLASS = {
  name: '[DEV] Réseaux — Groupe 1',
  code: 'DEV-RES-1',
  description:
    'Development fixture written by prisma/seed.js — safe to delete.',
};

const DEV_STUDENTS = [
  {
    firstName: 'Salma',
    lastName: 'Benali',
    email: 'etudiant1@example.com',
  },
  {
    firstName: 'Youssef',
    lastName: 'El Amrani',
    email: 'etudiant2@example.com',
  },
  {
    firstName: 'Nadia',
    lastName: 'Ouazzani',
    email: 'etudiant3@example.com',
  },
];

/**
 * Resolves a seeded role by name, failing loudly when the catalogue has not
 * been applied yet.
 *
 * @param {string} name
 * @returns {Promise<string>} the role id
 */
async function resolveRoleId(name) {
  const role = await prisma.userRole.findUnique({
    where: { name },
    select: { id: true },
  });

  if (!role) {
    throw new Error(
      `The ${name} role is missing from this database. Run \`npm run seed:roles\` first.`,
    );
  }

  return role.id;
}

/**
 * Creates the development teacher, or adds TEACHER to an existing account.
 *
 * @returns {Promise<{id: string, email: string} | null>} null when no teacher is
 *   configured, in which case the academic fixtures are skipped too
 */
async function ensureDevTeacher() {
  if (!DEV_TEACHER_EMAIL && !DEV_TEACHER_PASSWORD) {
    console.log(
      '[SEED] ○ No development teacher configured (DEMO_TEACHER_EMAIL + DEMO_TEACHER_PASSWORD) — skipping teacher and academic fixtures.',
    );
    return null;
  }

  if (!DEV_TEACHER_EMAIL || !DEV_TEACHER_PASSWORD) {
    throw new Error(
      'DEMO_TEACHER_EMAIL and DEMO_TEACHER_PASSWORD must be set together, or neither. Nothing was created.',
    );
  }

  const teacherRoleId = await resolveRoleId(DEV_TEACHER_ROLE);

  const existing = await prisma.user.findUnique({
    where: { email: DEV_TEACHER_EMAIL },
    select: { id: true, email: true },
  });

  if (existing) {
    const roleAssignments = await loadRoleAssignments(prisma, existing.id);
    const roleNames = roleAssignments.map(({ role }) => role.name);

    if (roleNames.includes('SUPERADMIN')) {
      console.warn(
        `[SEED] ⚠ ${DEV_TEACHER_EMAIL} already holds SUPERADMIN — refusing to add TEACHER from the seed (that combination is granted only by the audited \`npm run role:assign\`). Academic fixtures skipped.`,
      );
      return null;
    }

    if (roleNames.includes(DEV_TEACHER_ROLE)) {
      console.log(
        `[SEED] = ${DEV_TEACHER_EMAIL} already exists with TEACHER (password untouched)`,
      );
    } else {
      await prisma.userRoleAssignment.create({
        data: {
          userId: existing.id,
          roleId: teacherRoleId,
        },
      });
      console.log(
        `[SEED] + ${DEV_TEACHER_EMAIL} granted TEACHER (password untouched)`,
      );
    }

    return { id: existing.id, email: existing.email };
  }

  const passwordHash = await hashPassword(DEV_TEACHER_PASSWORD);

  // The account, its profile and its TEACHER assignment stay all-or-nothing.
  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: DEV_TEACHER_EMAIL,
        name: 'Dev Teacher',
        password: passwordHash,
        isActive: true,
        emailVerified: new Date(),
      },
    });

    await tx.profile.create({ data: { userId: user.id } });

    await tx.userRoleAssignment.create({
      data: {
        userId: user.id,
        roleId: teacherRoleId,
      },
    });

    return { id: user.id, email: user.email };
  });

  console.log(`[SEED] + ${created.email} (TEACHER, development account)`);
  return created;
}

/**
 * Ensures the development class exists, through the application's own
 * `ClassService.createClass` so BR-1.2 normalization and the audit row are
 * produced exactly as the API produces them.
 *
 * @param {string} teacherId
 * @returns {Promise<object>} the class row
 */
async function ensureDevClass(teacherId) {
  const nameNormalized = DEV_CLASS.name.trim().toLowerCase();

  const existing = await prisma.classGroup.findUnique({
    where: { teacherId_nameNormalized: { teacherId, nameNormalized } },
  });

  if (existing) {
    console.log(`[SEED] = class "${existing.name}" already present`);
    return existing;
  }

  const created = await ClassService.createClass({
    teacherId,
    data: DEV_CLASS,
  });

  console.log(`[SEED] + class "${created.name}" (${created.code})`);
  return created;
}

/**
 * Provisions the development students into the class.
 *
 * Uses `provisionStudent` — the same helper `POST /api/students` and the import
 * service use — so each fixture gets a `User` (role `USER`), a `StudentProfile`
 * with a BR-2.10 student number, and an `ACTIVE` `Enrollment` in one
 * transaction, with the student-number collision retry from BR-2.11.
 *
 * @param {object} params
 * @param {string} params.teacherId
 * @param {object} params.classGroup
 * @param {string} params.studentRoleId
 * @returns {Promise<number>} how many students were created
 */
async function ensureDevStudents({ teacherId, classGroup, studentRoleId }) {
  let createdCount = 0;

  for (const student of DEV_STUDENTS) {
    const existing = await prisma.user.findUnique({
      where: { email: student.email },
      select: { id: true },
    });

    if (existing) {
      console.log(`[SEED] = ${student.email} already present — skipped`);
      continue;
    }

    // One-time credentials, exactly as the student-creation path mints them
    // (BR-2.12): the plaintext is printed once, only the hash is stored.
    const temporaryPassword = generateTemporaryPassword();
    const temporaryPasswordHash = await hashPassword(temporaryPassword);
    const unusablePasswordHash = await hashPassword(
      crypto.randomBytes(32).toString('hex'),
    );

    let provisioned = null;

    for (
      let attempt = 0;
      attempt < MAX_STUDENT_NUMBER_ATTEMPTS && provisioned === null;
      attempt += 1
    ) {
      try {
        provisioned = await provisionStudent({
          actingTeacherId: teacherId,
          classGroup,
          studentRoleId,
          data: {
            firstName: student.firstName,
            lastName: student.lastName,
          },
          accountEmail: student.email,
          studentNumber: generateStudentNumber(),
          temporaryPasswordHash,
          unusablePasswordHash,
        });
      } catch (error) {
        const isLastAttempt = attempt === MAX_STUDENT_NUMBER_ATTEMPTS - 1;
        if (!isStudentNumberCollision(error) || isLastAttempt) throw error;
      }
    }

    createdCount += 1;
    console.log(
      `[SEED] + ${student.email} → ${provisioned.profile.studentNumber} (ACTIVE enrollment in "${classGroup.name}")`,
    );
    console.log(`[SEED]   one-time password: ${temporaryPassword}`);
  }

  return createdCount;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo seed is disabled in production.');
  }
  if (process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error(
      'Demo seed is disabled by default. Set ALLOW_DEMO_SEED=true explicitly for local development.',
    );
  }
  console.log('\n🌱 [SEED] Starting database seed...\n');

  const summary = await seedRoleCatalogue(prisma, { log: console.log });

  console.log(
    `[SEED]   ✓ roles: ${summary.roles.created.length} created, ${summary.roles.existing.length} already present`,
  );
  console.log(
    `[SEED]   ✓ permissions: ${summary.permissions.created.length} created, ${summary.permissions.existing.length} already present`,
  );
  console.log(
    `[SEED]   ✓ grants: ${summary.grants.created.length} created, ${summary.grants.existing.length} already present`,
  );

  await seedDemoUsers();

  // Academic fixtures, in dependency order: the teacher owns the class, and the
  // students are enrolled into it.
  const teacher = await ensureDevTeacher();

  if (teacher) {
    const classGroup = await ensureDevClass(teacher.id);
    const studentRoleId = await resolveRoleId(STUDENT_ROLE_NAME);

    await ensureDevStudents({
      teacherId: teacher.id,
      classGroup,
      studentRoleId,
    });

    console.log(`\n[SEED] 🔑 Development sign-in: ${teacher.email}`);
  }

  console.log('\n✅ [SEED] Database seeded successfully.\n');
}

main()
  .catch((e) => {
    console.error('[SEED] ❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
