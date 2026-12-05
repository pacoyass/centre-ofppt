import crypto from 'node:crypto';

import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { createAccount } from '../../../core/identity/create-account.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  generateTemporaryPassword,
  hashPassword,
} from '../../../core/utils/auth.js';
import { EmailService } from '../../../core/utils/email.service.js';
import { logger } from '../../../core/utils/logger.js';
import {
  PLACEHOLDER_EMAIL_DOMAIN,
  ROSTER_PAGE_LIMIT_DEFAULT,
  STUDENT_NUMBER_PREFIX,
  STUDENT_NUMBER_RANDOM_LENGTH,
} from '../schemas/student.schemas.js';

/**
 * Student provisioning — `business_rules.md` BR-2.10/BR-2.11/BR-2.12/BR-2.14
 * and `api_contracts.md` § 3.
 *
 * ## The atomicity contract (BR-2.14 **[C]**)
 * `POST /api/students` writes `User` + `StudentProfile` + `Enrollment` in **one
 * transaction** (`system_architecture.md`:322). If the enrollment cannot be
 * written the whole creation rolls back — no orphan profile, no orphan user and,
 * because the number is drawn inside the same transaction, no consumed number.
 *
 * ## Student number allocation (BR-2.10 / BR-2.11 **[C]**)
 * `STU-` + 8 characters drawn with `crypto.randomInt` from the ambiguity-free
 * base32 alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. The number is opaque: it
 * encodes no name, date, class or national identifier, and no request field,
 * query or header may supply or change it (BR-2.12 — enforced by the strict
 * request schema, which rejects a supplied `studentNumber` with `400`).
 *
 * Uniqueness is the `@@unique([studentNumberNormalized])` index, not an
 * application check. A `P2002` **scoped to that index** discards the candidate
 * and draws a fresh one, bounded to five attempts; exhaustion rolls the
 * creation back with `503 STUDENT_NUMBER_ALLOCATION_FAILED`. A `P2002` from any
 * other constraint (`users.email`, `(studentProfileId, classGroupId)`) is never
 * retried as a number collision — it propagates as its own conflict.
 *
 * ## Credentials
 * The account is created with an unusable `password` (a random 32-byte secret
 * whose plaintext is discarded immediately, so it can never be presented) plus a
 * `temporaryPasswordHash` holding an Argon2id hash of the generated temporary
 * password. `temporaryPasswordHash !== null` is the single marker that means
 * "mandatory first-login setup is pending"; clearing it — which only the setup
 * endpoint does — is what removes the temporary credential permanently. No
 * plaintext credential is ever persisted, logged or written to an audit row.
 */

/** The owner decision: students reuse the existing `USER` role (`A-12`). */
export const STUDENT_ROLE_NAME = 'USER';

/** BR-2.11 — five candidates, then give up and roll back. */
export const MAX_STUDENT_NUMBER_ATTEMPTS = 5;

/** BR-2.10 — the ambiguity-free alphabet, verbatim (no `I`, `L`, `O`, `U`). */
const STUDENT_NUMBER_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Local part of a placeholder address; long enough that a clash is unreal. */
const PLACEHOLDER_LOCAL_PART_LENGTH = 16;

/**
 * Draws `length` characters from `alphabet` using the CSPRNG.
 *
 * @param {string} alphabet
 * @param {number} length
 * @returns {string}
 */
function drawFromAlphabet(alphabet, length) {
  let out = '';
  while (out.length < length) {
    out += alphabet[crypto.randomInt(alphabet.length)];
  }
  return out;
}

/**
 * Generates one candidate student number (BR-2.10).
 *
 * @returns {string} `STU-` followed by 8 base32 characters
 */
export function generateStudentNumber() {
  return `${STUDENT_NUMBER_PREFIX}${drawFromAlphabet(
    STUDENT_NUMBER_ALPHABET,
    STUDENT_NUMBER_RANDOM_LENGTH,
  )}`;
}

/**
 * The `DEC-2` normalization: trim, collapse internal whitespace, uppercase.
 *
 * This value — not the display form — is the uniqueness authority, so it is
 * also what a student-number lookup must be matched against.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeStudentNumber(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

/**
 * True for the synthetic address used when the teacher supplies none.
 *
 * @param {unknown} email
 * @returns {boolean}
 */
export function isPlaceholderEmail(email) {
  return (
    typeof email === 'string' &&
    email.toLowerCase().endsWith(`@${PLACEHOLDER_EMAIL_DOMAIN}`)
  );
}

/**
 * Builds a placeholder address.
 *
 * Deliberately derived from its **own** random draw rather than from the
 * student number: if it were derived from the number, a number collision would
 * also collide `users.email`, and BR-2.11 forbids retrying an email conflict as
 * a number collision — the creation would fail with the wrong error instead of
 * drawing a fresh candidate.
 *
 * @returns {string}
 */
function buildPlaceholderEmail() {
  return `${drawFromAlphabet(
    STUDENT_NUMBER_ALPHABET,
    PLACEHOLDER_LOCAL_PART_LENGTH,
  ).toLowerCase()}@${PLACEHOLDER_EMAIL_DOMAIN}`;
}

/**
 * Reads the offending index/columns off a unique-constraint violation.
 *
 * Prisma exposes `error.meta.target`: an array of the offending model fields,
 * or the constraint name as a string when the driver reports it that way.
 *
 * @param {unknown} error
 * @returns {string}
 */
function uniqueTarget(error) {
  if (error?.code !== 'P2002') return '';

  const target = error.meta?.target;
  if (Array.isArray(target)) return target.join(',');
  return typeof target === 'string' ? target : '';
}

/**
 * BR-2.11 — only a collision on the `studentNumberNormalized` index is retried.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isStudentNumberCollision(error) {
  return uniqueTarget(error).includes('studentNumberNormalized');
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isEmailConflict(error) {
  return uniqueTarget(error).includes('email');
}

/**
 * @param {unknown} teacherId
 * @returns {string}
 */
function assertActingTeacher(teacherId) {
  if (typeof teacherId !== 'string' || teacherId.length === 0) {
    throw new UnauthorizedError(
      'An authenticated teacher is required',
      'AUTH_MISSING',
    );
  }
  return teacherId;
}

/**
 * Writes `User` + `UserRoleAssignment` + `StudentProfile` + `Enrollment` in one
 * transaction, with the creation audit row inside the same transaction so the
 * ledger and the records commit or roll back together.
 *
 * @returns {Promise<{ profile: object, enrollment: object }>}
 */
export async function provisionStudent({
  actingTeacherId,
  classGroup,
  studentRoleId,
  data,
  accountEmail,
  studentNumber,
  temporaryPasswordHash,
  unusablePasswordHash,
  actor,
  // Optional caller transaction (owner decision 2026-11-07, § 25.2): the import
  // path provisions a chunk of rows inside ONE transaction (BR-3.23). Omitted,
  // this helper keeps opening its own, which is what `createStudent` still does.
  tx: providedTx = null,
}) {
  const writeWithin = async (tx) => {
    // The account, its profile and its role grant come from the one primitive
    // every creation path uses (`core/identity/create-account.js`). This path used
    // to write its own `user.create` and grant without a profile, so an imported
    // or provisioned student reached `/users/profile` in a state it answers with
    // an error — the account could sign in and then open nothing.
    //
    // `emailVerified: null` is passed explicitly to preserve this path's existing
    // behaviour: it never set the column. The invitation and seed paths verify the
    // address because possession of the mailbox was proven there; provisioning a
    // student does not prove that.
    const user = await createAccount({
      tx,
      email: accountEmail,
      name: `${data.firstName} ${data.lastName}`,
      // Not a usable credential: the plaintext was discarded and never left
      // this process. Its only job is to keep the normal login path from
      // classifying the account as OAuth-only (`user.password === null`).
      passwordHash: unusablePasswordHash,
      temporaryPasswordHash,
      roleId: studentRoleId,
      assignedById: actingTeacherId,
      // BR-3.22: the account is active from creation. Reactivation is not a
      // step the student has to perform; only the password is still pending.
      isActive: true,
      emailVerified: null,
    });

    await tx.studentProfile.create({
      data: {
        userId: user.id,
        firstName: data.firstName,
        lastName: data.lastName,
        studentNumber,
        studentNumberNormalized: normalizeStudentNumber(studentNumber),
      },
    });

    // The payload the caller publishes — the profile plus its account email — is
    // read back once inside the same transaction through the same allow-list
    // projection. Reading it instead of assembling it from the inputs keeps the
    // value whatever the column actually stored.
    const profile = await tx.studentProfile.findFirst({
      where: { userId: user.id },
      select: {
        id: true,
        studentNumber: true,
        firstName: true,
        lastName: true,
        notes: true,
        createdAt: true,
        updatedAt: true,
        user: { select: { email: true } },
      },
    });

    const enrollment = await tx.enrollment.create({
      data: {
        studentProfileId: profile.id,
        classGroupId: classGroup.id,
        status: 'ACTIVE',
        createdByUserId: actingTeacherId,
      },
    });

    await AuditService.log(
      {
        userId: actingTeacherId,
        action: AuditAction.STUDENT_CREATED,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        // No credential, no hash and no placeholder address: the row records
        // that provisioning happened and whether a real address was attached.
        details: {
          studentProfileId: profile.id,
          enrollmentId: enrollment.id,
          classGroupId: classGroup.id,
          studentNumber: profile.studentNumber,
          hasRealEmail: !isPlaceholderEmail(accountEmail),
        },
      },
      tx,
    );

    return { profile, enrollment };
  };

  return providedTx
    ? writeWithin(providedTx)
    : prisma.$transaction(writeWithin);
}

/**
 * Escapes a value before it is interpolated into the email HTML.
 *
 * The repository has one other local copy of this function
 * (`modules/auth/services/mfa.service.js` L13-20) and no shared export, so this
 * mirrors it rather than adding a new core utility or exporting a private
 * helper across module boundaries. It matters here specifically: the generated
 * temporary password draws from an alphabet that contains `&`, so an unescaped
 * value could form an HTML entity and be displayed as a different string from
 * the one that was hashed.
 *
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Emails the temporary credentials when the teacher supplied a real address.
 *
 * Runs **after** the transaction commits: an email provider failure must not
 * roll back a student that already exists. `EmailService.sendEmail` throws when
 * the provider refuses a message (that is what lets the notification worker
 * retry), so the call goes through `bestEffort`, which turns the failure back
 * into `false` for this caller to act on.
 *
 * ## Why the message names the route and the identifier
 *
 * A student's first sign-in is **not** the normal email login. The temporary
 * credential is verified only by `POST /api/auth/student-login`, which matches
 * on the **student number**; the ordinary `/api/auth/login` compares against
 * `users.password`, which for a provisioned student holds a throwaway hash that
 * no password can satisfy. An earlier version of this email showed the two
 * values as unlabelled boxes and said only "use the credentials below", so a
 * student could reasonably try `email + temporary password` at the normal sign-in
 * form and be told the password was wrong — with every failed attempt counting
 * toward the shared lockout. The labels and the route are therefore part of the
 * fix, not decoration.
 *
 * @returns {Promise<boolean>} whether the provider accepted the message
 */
async function deliverCredentialsByEmail({
  email,
  firstName,
  studentNumber,
  temporaryPassword,
}) {
  if (!email || isPlaceholderEmail(email)) return false;

  const safeName = escapeHtml(firstName);
  const safeStudentNumber = escapeHtml(studentNumber);
  const safeTemporaryPassword = escapeHtml(temporaryPassword);

  const content = `
    <h1 class="heading">Welcome, ${safeName}</h1>
    <p class="text">A TOPOS account has been created for you. Your first sign-in
    uses the two values below, and you will choose your own password immediately
    afterwards.</p>
    <p class="text"><strong>Student Number</strong></p>
    <div class="code-block">${safeStudentNumber}</div>
    <p class="text"><strong>Temporary Password</strong></p>
    <div class="code-block">${safeTemporaryPassword}</div>
    <p class="text"><strong>Where to sign in.</strong> Open
    <strong>/auth/student</strong>, or open the sign-in page
    <strong>/auth/login</strong> and select <strong>Student Space</strong>. Do
    not use the Teacher Space form.</p>
    <p class="text">Enter your <strong>Student Number</strong> (the first value
    above) in the Student Number field, <strong>not your email address</strong>,
    and the Temporary Password in the password field. <strong>Do not enter the
    Student Number in the password field.</strong></p>
    <p class="text">The Temporary Password is only used for this first step. You
    will be asked to choose your own password immediately, and the temporary one
    stops working as soon as you do. <strong>After setup</strong>, sign in with
    the permanent credentials supported by your account — the email address and
    password you set, if your account has an email address.</p>
    <p class="text">If you were not expecting this account, you can ignore this
    message.</p>
  `;

  return EmailService.bestEffort('student-credentials email', () =>
    EmailService.sendEmail(
      email,
      'Your TOPOS student account',
      EmailService.getBaseTemplate(content, 'Your TOPOS student account'),
    ),
  );
}

/* -------------------------------------------------------------------------
 * Class roster reads — `GET /api/classes/:classId/students`
 * ---------------------------------------------------------------------- */

/**
 * BR-10.6 **[P]** — a student with no graded attempt reports `"—"`, never `0`.
 * The roster is teacher-facing, so "no work graded yet" has to stay
 * distinguishable from "graded and scored zero".
 */
export const ROSTER_AVERAGE_NO_DATA = '—';

/**
 * BR-10.7 **[P]** — percentages are displayed to one decimal, derived from the
 * two-decimal stored value rather than from an already-rounded input.
 */
const ROSTER_AVERAGE_DECIMALS = 1;

/**
 * Ordering for one roster page.
 *
 * `id` is appended as a tiebreaker to both orders: two enrollments can share a
 * family name and a first name, and offset pagination over a non-total order can
 * repeat or skip a row between pages.
 *
 * @param {string} sort
 * @returns {object[]}
 */
function toRosterOrderBy(sort) {
  if (sort === 'enrolledAt') {
    return [{ enrolledAt: 'desc' }, { id: 'asc' }];
  }

  return [
    { studentProfile: { lastName: 'asc' } },
    { studentProfile: { firstName: 'asc' } },
    { id: 'asc' },
  ];
}

/**
 * Adds `gradedAttempts` and `average` to a page of enrollments.
 *
 * Exactly one extra query for the whole page — never one per row. The attempts
 * are fetched by `enrollmentId IN (page ids)`, which is an indexed column, and
 * folded into a map in memory, so the work is bounded by the page size rather
 * than by the size of the class.
 *
 * `Attempt.enrollmentId` is *stored* on the attempt rather than derived from the
 * student (BR-2.6 **[P]**), so the summary stays exact after a withdrawal, a
 * completion or a reactivation: the graded work belongs to the enrollment that
 * authorised it, permanently.
 *
 * @param {object[]} enrollments
 * @returns {Promise<object[]>}
 */
async function attachGradedSummary(enrollments) {
  if (enrollments.length === 0) return [];

  const scored = await prisma.attempt.findMany({
    where: {
      enrollmentId: { in: enrollments.map((enrollment) => enrollment.id) },
      status: 'GRADED',
      // BR-10.3 **[P]** — averages include graded *and published* results;
      // `VOID` attempts are already excluded by the `GRADED` filter. The
      // nested `result` filter is a relation predicate.
      result: { publishedAt: { not: null } },
    },
    select: {
      enrollmentId: true,
      result: { select: { percentage: true } },
    },
  });

  const perEnrollment = new Map();

  for (const attempt of scored) {
    const percentage = Number(attempt.result?.percentage);

    if (!Number.isFinite(percentage)) continue;

    const values = perEnrollment.get(attempt.enrollmentId) ?? [];
    values.push(percentage);
    perEnrollment.set(attempt.enrollmentId, values);
  }

  return enrollments.map((enrollment) => {
    const values = perEnrollment.get(enrollment.id) ?? [];

    return {
      ...enrollment,
      gradedAttempts: values.length,
      average:
        values.length === 0
          ? ROSTER_AVERAGE_NO_DATA
          : (
              values.reduce((total, value) => total + value, 0) / values.length
            ).toFixed(ROSTER_AVERAGE_DECIMALS),
    };
  });
}

/**
 * BR-8.4/BR-10.4 — an appeal counts as open while it is `SUBMITTED` or
 * `UNDER_REVIEW`. Every other state is final (BR-8.9).
 */
const OPEN_APPEAL_STATUSES = ['SUBMITTED', 'UNDER_REVIEW'];

/**
 * The projection the profile-update response needs.
 *
 * An allow-list again: `userId`, `studentNumberNormalized` and the credential
 * columns on `users` are not selected, so a later schema addition cannot reach a
 * response by accident.
 */
const STUDENT_PROFILE_SELECT = {
  id: true,
  studentNumber: true,
  firstName: true,
  lastName: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
};

/**
 * Re-proves ownership of a profile the route guard already resolved, and narrows
 * its enrollments to the acting teacher's classes.
 *
 * `listClassRoster` re-checks its `classGroup` for the same reason: the guard
 * proves ownership for the route, and this proves it again for a direct service
 * call, so a mis-wired route cannot publish another teacher's student. Both
 * checks use the same predicate (`classGroup.teacherId`) — this is not a second
 * ownership mechanism.
 *
 * The filter is not only a check: it is what guarantees the enrollments the
 * serializer publishes are the caller's. An empty result means "no enrollment in
 * any class this teacher owns", which answers exactly as "no such student".
 *
 * @param {object|null|undefined} student ownership-proven `StudentProfile`
 * @param {string} actingTeacherId
 * @returns {{ profile: object, enrollments: object[] }}
 */
function assertOwnedStudentRecord(student, actingTeacherId) {
  const enrollments = Array.isArray(student?.enrollments)
    ? student.enrollments.filter(
        (enrollment) => enrollment.classGroup?.teacherId === actingTeacherId,
      )
    : [];

  if (!student?.id || enrollments.length === 0) {
    throw new NotFoundError('Student not found');
  }

  return { profile: student, enrollments };
}

/**
 * Reduces a validated update body to the columns it may change.
 *
 * The strict request schema already rejects every other key, so this is the second
 * of two gates: only these three columns are ever assembled into a write,
 * whatever the body contained. `!== undefined` (rather than a truthiness test)
 * keeps an explicit `notes: null` — "clear the notes" — as a real change.
 *
 * @param {object} [data]
 * @returns {object}
 */
function toProfileUpdate(data = {}) {
  const changes = {};
  if (data.firstName !== undefined) changes.firstName = data.firstName;
  if (data.lastName !== undefined) changes.lastName = data.lastName;
  if (data.notes !== undefined) changes.notes = data.notes;
  return changes;
}

/**
 * The student-detail summary — `api_contracts.md`:484.
 *
 * Exactly two extra queries, never one per enrollment: the attempts are fetched by
 * `enrollmentId IN (...)` and the appeals by the profile plus the same enrollment
 * set. Both are scoped by the owned enrollments, so a teacher can neither count
 * nor infer work done in another teacher's class.
 *
 * `attempts` and `average` are computed from one population on purpose — `GRADED`
 * attempts whose result is published (BR-10.3) — so the count always describes the
 * scores it summarises. BR-10.6's `"—"` is reused for the empty case, which is
 * what keeps "nothing graded yet" distinguishable from a genuine zero.
 *
 * @param {string} studentProfileId
 * @param {object[]} enrollments owned enrollments
 * @returns {Promise<{attempts: number, average: string, openAppeals: number}>}
 */
async function summarizeStudentWork(studentProfileId, enrollments) {
  const enrollmentIds = enrollments.map((enrollment) => enrollment.id);

  const [scored, openAppeals] = await Promise.all([
    prisma.attempt.findMany({
      where: {
        enrollmentId: { in: enrollmentIds },
        status: 'GRADED',
        result: { publishedAt: { not: null } },
      },
      select: {
        result: { select: { percentage: true } },
      },
    }),
    prisma.appeal.count({
      where: {
        studentProfileId,
        status: { in: OPEN_APPEAL_STATUSES },
        // Scoped through the attempt's stored `enrollmentId` (BR-2.6), so an
        // appeal raised in another teacher's class is not counted here.
        attempt: { enrollmentId: { in: enrollmentIds } },
      },
    }),
  ]);

  const values = scored
    .map((attempt) => Number(attempt.result?.percentage))
    .filter((value) => Number.isFinite(value));

  return {
    attempts: values.length,
    average:
      values.length === 0
        ? ROSTER_AVERAGE_NO_DATA
        : (
            values.reduce((total, value) => total + value, 0) / values.length
          ).toFixed(ROSTER_AVERAGE_DECIMALS),
    openAppeals,
  };
}

export class StudentService {
  /**
   * `POST /api/students` — create one student account inside a class.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from `req.user.userId`
   * @param {object} params.data validated body
   * @param {{ ipAddress?: string, userAgent?: string }} [params.actor]
   * @returns {Promise<object>}
   */
  static async createStudent({ teacherId, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    // Fail before anything is written: an account created without a role would
    // be unable to do anything, and the missing seed is an operator error.
    const studentRole = await prisma.userRole.findFirst({
      where: { name: STUDENT_ROLE_NAME },
      select: { id: true },
    });

    if (!studentRole) {
      throw new AppError(
        `The ${STUDENT_ROLE_NAME} role is not seeded; run "npm run seed:roles"`,
        500,
        true,
        'ROLE_NOT_SEEDED',
      );
    }

    // Ownership first, exactly as `loadOwnedClass` resolves it: a class that is
    // absent or belongs to another teacher answers the same `404`, so class ids
    // cannot be probed for existence (`system_architecture.md` § 6).
    const classGroup = await prisma.classGroup.findUnique({
      where: { id: data.classGroupId },
    });

    if (!classGroup || classGroup.teacherId !== actingTeacherId) {
      throw new NotFoundError('Class not found');
    }

    // BR-1.5 / api_contracts.md:164 — an archived class accepts no enrollment,
    // and because enrollment is part of the same transaction, it accepts no
    // student creation either.
    if (classGroup.status === 'ARCHIVED') {
      throw new ConflictError(
        'Cannot enroll a student into an archived class',
        'CLASS_ARCHIVED',
      );
    }

    const suppliedEmail = data.email ?? null;

    // `student.invalid` is reserved for synthetic addresses. A client must not
    // be able to claim one, because that would forge the "no address on file"
    // state that forces the student to supply a real one during setup.
    if (suppliedEmail && isPlaceholderEmail(suppliedEmail)) {
      throw new BadRequestError('Enter a valid email address');
    }

    if (suppliedEmail) {
      const existingUser = await prisma.user.findFirst({
        where: { email: suppliedEmail },
        select: { id: true },
      });
      if (existingUser) {
        throw new ConflictError(
          'A user with this email already exists',
          'STUDENT_EMAIL_TAKEN',
        );
      }
    }

    // Hashed once, before the transaction: Argon2 is CPU-bound and must not
    // hold a database connection open for the duration.
    const temporaryPassword = generateTemporaryPassword();
    const temporaryPasswordHash = await hashPassword(temporaryPassword);
    const unusablePasswordHash = await hashPassword(
      crypto.randomBytes(32).toString('hex'),
    );

    for (let attempt = 0; attempt < MAX_STUDENT_NUMBER_ATTEMPTS; attempt += 1) {
      const studentNumber = generateStudentNumber();
      const accountEmail = suppliedEmail ?? buildPlaceholderEmail();

      try {
        const { profile, enrollment } = await provisionStudent({
          actingTeacherId,
          classGroup,
          studentRoleId: studentRole.id,
          data,
          accountEmail,
          studentNumber,
          temporaryPasswordHash,
          unusablePasswordHash,
          actor,
        });

        const credentialsEmailed = await deliverCredentialsByEmail({
          email: accountEmail,
          firstName: data.firstName,
          studentNumber: profile.studentNumber,
          temporaryPassword,
        });

        if (suppliedEmail && !credentialsEmailed) {
          logger.warn(
            `[Academics] Credential email was not delivered for student ${profile.id}; the creation response carries the temporary password instead.`,
          );
        }

        return {
          profile,
          enrollment,
          credentialsEmailed,
          emailOnFile: isPlaceholderEmail(accountEmail) ? null : accountEmail,
          requiresEmailAtSetup: isPlaceholderEmail(accountEmail),
          // The plaintext credential leaves the process exactly once, and only
          // when the teacher has to hand it over in person. If the provider
          // accepted the message there is nothing to display.
          temporaryPassword: credentialsEmailed ? null : temporaryPassword,
        };
      } catch (error) {
        if (isStudentNumberCollision(error)) continue;

        if (isEmailConflict(error)) {
          throw new ConflictError(
            'A user with this email already exists',
            'STUDENT_EMAIL_TAKEN',
          );
        }

        throw error;
      }
    }

    // BR-2.11 — exhaustion rolls the creation back; the transaction above never
    // committed, so no profile, no user and no number exist.
    throw new AppError(
      'Could not allocate a unique student number',
      503,
      true,
      'STUDENT_NUMBER_ALLOCATION_FAILED',
    );
  }

  /**
   * Reads one page of an owned class roster — `api_contracts.md` § 3.
   *
   * Ownership is proved twice on purpose. `loadOwnedClass` already resolved and
   * checked the class for the route; `classGroup` is re-checked here against the
   * acting teacher so a direct service call cannot list another teacher's
   * roster even if a route were mis-wired. Neither re-check replaces the scoping
   * that actually protects the data: every query below is constrained by
   * `classGroupId`, so no other class and no unrelated student can enter the
   * result set in the first place.
   *
   * Class lifecycle state is deliberately not consulted. BR-1.6 **[P]** keeps
   * "existing reads (roster, results, appeals)" working for an `ARCHIVED` class,
   * so an archived class answers this endpoint normally.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {{ id: string, teacherId: string }} params.classGroup ownership-proven row
   * @param {object} params.options validated `classRosterQuerySchema` output
   * @returns {Promise<{items: object[], total: number, page: number, limit: number}>}
   */
  static async listClassRoster({ teacherId, classGroup, options = {} } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    if (!classGroup || classGroup.teacherId !== actingTeacherId) {
      // The same leak-free answer `loadOwnedClass` produces: a class owned by
      // someone else is reported exactly as one that does not exist.
      throw new NotFoundError('Class not found');
    }

    const {
      page = 1,
      limit = 50,
      status = 'ACTIVE',
      search,
      sort = 'lastName',
    } = options;

    // One predicate for both reads below, so `total` always describes the page.
    const where = { classGroupId: classGroup.id };

    // BR-1.6 — `ALL` is a real filter value, so history stays reachable rather
    // than being an implicit fallback.
    if (status !== 'ALL') where.status = status;

    if (search) {
      const normalizedSearch = normalizeStudentNumber(search);

      where.studentProfile = {
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          // BR-2.12 — "search by number remains available on the roster query".
          // The normalized column holds the canonical form (DEC-2), so the term
          // is normalized with the same exported function before matching.
          // Case-sensitive `contains`: the old `LIKE` here carried no
          // `mode`, so this match stayed case-sensitive on an already-normalized
          // column.
          { studentNumberNormalized: { contains: normalizedSearch } },
          { user: { email: { contains: search, mode: 'insensitive' } } },
        ],
      };
    }

    const [enrollments, total] = await Promise.all([
      prisma.enrollment.findMany({
        where,
        // An allow-list, not a bare `include`: the account email is the only
        // field taken from `users`, so no credential, hash or internal flag can
        // reach the response even if the row grows new columns.
        select: {
          id: true,
          studentProfileId: true,
          status: true,
          enrolledAt: true,
          studentProfile: {
            select: {
              firstName: true,
              lastName: true,
              studentNumber: true,
              user: { select: { email: true } },
            },
          },
        },
        orderBy: toRosterOrderBy(sort),
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.enrollment.count({ where }),
    ]);

    return {
      items: await attachGradedSummary(enrollments),
      total,
      page,
      limit,
    };
  }

  /**
   * `GET /api/students` — every student enrolled in a class this teacher owns.
   *
   * ## Why the query is rooted at `StudentProfile`, not `Enrollment`
   *
   * A student can sit in several of the teacher's classes at once, and the
   * requirement is that they appear **once**. Rooting the query at the profile
   * makes that structural: `enrollments: { some: ... }` is a membership test, so
   * the row set cannot contain the same student twice and no in-memory
   * de-duplication is needed (`groupBy` over join rows would have been the
   * alternative, and it would have lost the profile fields anyway).
   *
   * Pagination therefore happens on the profile query — `skip`/`take` at the
   * database — and `count` runs over the same `where`, so `total` always
   * describes the filter rather than the page.
   *
   * ## Ownership
   *
   * The teacher comes from `assertActingTeacher`, which accepts only a non-empty
   * string and nothing from the request body or query. The boundary is a single
   * predicate — `classGroup.teacherId` — reached through the enrollment. A
   * student whose only enrolments belong to another teacher matches nothing and
   * is not merely hidden afterwards.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from `req.user.userId`
   * @param {{page?: number, limit?: number, status?: string, search?: string}} [params.options]
   * @returns {Promise<{items: object[], total: number, page: number, limit: number}>}
   */
  static async listOwnedStudents({ teacherId, options = {} } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    const {
      page = 1,
      limit = ROSTER_PAGE_LIMIT_DEFAULT,
      status = 'ACTIVE',
      search,
    } = options;

    // Membership: at least one enrolment of this student in one of this
    // teacher's classes, in the requested lifecycle state. `ALL` is the
    // documented way to ask for history, exactly as on the roster.
    const membership = { classGroup: { teacherId: actingTeacherId } };
    if (status !== 'ALL') membership.status = status;

    const where = { enrollments: { some: membership } };

    if (search) {
      // Three fields only: first name, last name and the student number. That is
      // the agreed contract for this list, so the account email — which the
      // per-class roster query does match — is deliberately absent here. Email
      // stays visible in the response; it is simply not searchable.
      //
      // The number keeps the roster's normalization (DEC-2).
      // `studentNumberNormalized` carries no `mode`: it is already canonical and
      // the roster matched it case-sensitively too.
      const normalizedSearch = normalizeStudentNumber(search);
      where.OR = [
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { studentNumberNormalized: { contains: normalizedSearch } },
      ];
    }

    const [profiles, total] = await Promise.all([
      prisma.studentProfile.findMany({
        where,
        // An allow-list, not a bare `include`: the account email is the only
        // column taken from `users`, so no credential, hash or internal flag can
        // reach the response even if the row grows new columns.
        select: {
          id: true,
          studentNumber: true,
          firstName: true,
          lastName: true,
          createdAt: true,
          user: { select: { email: true } },
          enrollments: {
            // Only this teacher's classes, so the nested list cannot leak a
            // class the caller does not own.
            where: { classGroup: { teacherId: actingTeacherId } },
            select: {
              status: true,
              enrolledAt: true,
              classGroup: { select: { id: true, name: true, code: true } },
            },
            orderBy: { enrolledAt: 'desc' },
          },
        },
        // Deterministic: surname, then given name, then the primary key as the
        // tie-breaker. Without the last key two students sharing both names
        // could swap places between pages.
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.studentProfile.count({ where }),
    ]);

    return { items: profiles, total, page, limit };
  }

  /**
   * `GET /api/students/:studentProfileId` — one owned student in detail.
   *
   * Ownership arrives already proven: `loadOwnedStudent` resolved the profile
   * through its enrollment chain and scoped its `enrollments` to this teacher's
   * classes, so nothing here has to establish the boundary —
   * `assertOwnedStudentRecord` re-proves it for a direct call, and the summary is
   * computed from the scoped enrollments only.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from `req.user.userId`
   * @param {object} params.student ownership-proven `StudentProfile`
   * @returns {Promise<{profile: object, enrollments: object[], summary: object}>}
   */
  static async getStudent({ teacherId, student } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const { profile, enrollments } = assertOwnedStudentRecord(
      student,
      actingTeacherId,
    );

    const summary = await summarizeStudentWork(profile.id, enrollments);

    return { profile, enrollments, summary };
  }

  /**
   * `PATCH /api/students/:studentProfileId` — correct one owned student's name
   * or notes (`api_contracts.md`:504).
   *
   * ## What this cannot change
   * Only `firstName`, `lastName` and `notes` reach the write, and the strict
   * schema has already rejected everything else — `studentNumber` above all,
   * which BR-2.12 **[C]** makes permanent and never client-supplied. Nothing here
   * touches `users`: the account email, the temporary-password hash, the setup
   * state and every credential belong to the onboarding lifecycle, not to this
   * endpoint. No enrollment is read or written, so no membership, `enrolledAt` or
   * `endedAt` can move, and no attempt, answer, grade, result, appeal or
   * grade-history row is touched (BR-2.4).
   *
   * ## Audit
   * The profile write and its audit row share one transaction, so an update that
   * fails cannot leave an audit entry for a change that did not happen. The audit
   * call is deliberately **not** strict: an audit failure here is logged and
   * swallowed, exactly as for classes and every other call site, so this endpoint
   * cannot inherit the enrollment lifecycle's abort-on-audit-failure behaviour by
   * accident.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from `req.user.userId`
   * @param {object} params.student ownership-proven `StudentProfile`
   * @param {object} params.data validated body (`firstName`/`lastName`/`notes`)
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>} the updated `StudentProfile`
   */
  static async updateStudent({ teacherId, student, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const { profile } = assertOwnedStudentRecord(student, actingTeacherId);
    const changes = toProfileUpdate(data);

    return prisma.$transaction(async (tx) => {
      // The published projection includes the account email, so the same
      // allow-list select is applied to the write itself: one statement, and the
      // returned row is the projection rather than the full record.
      const updated = await tx.studentProfile.update({
        where: { id: profile.id },
        data: changes,
        select: {
          ...STUDENT_PROFILE_SELECT,
          user: { select: { email: true } },
        },
      });

      await AuditService.log(
        {
          userId: actingTeacherId,
          action: AuditAction.STUDENT_UPDATED,
          ipAddress: actor?.ipAddress,
          userAgent: actor?.userAgent,
          // Field *names*, never values: the trail records that a correction
          // happened and which columns it touched, not the personal data itself.
          details: {
            studentProfileId: updated.id,
            fields: Object.keys(changes),
          },
        },
        tx,
      );

      return updated;
    });
  }
}
