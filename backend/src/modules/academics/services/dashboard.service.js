import { Prisma } from '@prisma/client';

import prisma from '../../../core/config/prisma.js';
import { UnauthorizedError } from '../../../core/errors/errors.js';

const { Decimal } = Prisma;

/**
 * Teacher dashboard — `api_contracts.md` § 9 and `business_rules.md` § 10.
 *
 * One owner-scoped read. Every query carries `teacherId` (or reaches it through
 * `assessmentVersion.assessment.teacherId`), so no number can include another
 * teacher's class, assessment, attempt or appeal (BR-10.1). Nothing is computed
 * in a component and nothing is derived from a rounded input.
 *
 * ## What each number means, and where it comes from
 *
 * - **`students`** — distinct `StudentProfile` with an `ACTIVE` enrollment in at
 *   least one **active** class of this teacher (BR-10.2). The query asks for
 *   `distinct` on `studentProfileId`, so a student in two of the teacher's
 *   classes counts once.
 * - **`classes`** — the teacher's **active** classes. Archived classes are
 *   excluded because they cannot hold an active enrollment, which is the same
 *   population BR-10.2 counts; a class count that included archived rows would
 *   describe a different set from every other number on the page.
 * - **`exercises` / `exams`** — owned assessments by type with status
 *   `PUBLISHED`. `draftAssessments` counts `DRAFT` separately, so counting drafts
 *   in both places would double-count them; `ARCHIVED` is history and appears in
 *   neither.
 * - **`pendingAppeals`** — `SUBMITTED` or `UNDER_REVIEW` (BR-10.4), on this
 *   teacher's assessments.
 * - **`ungradedAttempts`** — `SUBMITTED` attempts on this teacher's versions that
 *   have no result yet. Submission grades immediately in this build, so the
 *   number is expected to be `0`; it is computed rather than hard-coded so a
 *   future deferred-grading path shows up here instead of being invisible.
 * - **`classes[].students`** — active enrollments in that class, which is the
 *   same definition as the total, scoped to one class.
 * - **`classes[].gradedAttempts`** — `GRADED` attempts whose enrollment belongs
 *   to that class, `VOID` excluded (BR-5.7: a voided attempt is excluded from
 *   statistics).
 * - **`classes[].averagePercentage`** — the mean of the **stored** 2-decimal
 *   `AttemptResult.percentage` over **published** results only (BR-10.3), rounded
 *   half-up to **1 decimal** (BR-10.7), and `null` when the class has none
 *   (BR-10.6 renders "—"). It is `null` — not `0` — also when a class has graded
 *   attempts but none published: BR-10.3 forbids averaging an unpublished score,
 *   and BR-10.6's "zero graded attempts" is the common case rather than the only
 *   one. Both facts are reported: the count is shown, the average reads "—".
 * - **`recentSubmissions`** — the last `submittedAt` attempts (default 10, BR-10.5),
 *   newest first, `VOID` excluded (BR-5.7), with the student's name, the version
 *   snapshot's title, the score when a result exists, and the publication state.
 * - **`pendingAppeals` list** — the same status set as the count, **oldest
 *   first** (a queue is worked oldest-first), capped at the same default 10. The
 *   contract shows the list without stating an order or a cap; both are recorded
 *   in `task.md` as interpretations rather than invented policy.
 *
 * ## What this deliberately does not do
 *
 * No filters: § 9 documents **no query parameters** for this endpoint, and
 * BR-10.3's "unless a teacher-only filter says otherwise" names a filter the
 * contract never specifies. Inventing one here would be inventing the metric.
 */

/** BR-10.5 default page size for the activity lists. */
const DEFAULT_LIST_LIMIT = 10;

/** Statuses that count as a pending appeal (BR-10.4). */
const PENDING_APPEAL_STATUSES = Object.freeze(['SUBMITTED', 'UNDER_REVIEW']);

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {string}
 * @throws {UnauthorizedError} when the value is not a usable id
 */
function requireId(value, name) {
  if (
    typeof value !== 'string' ||
    value.trim().length === 0 ||
    value.length > 64
  ) {
    throw new UnauthorizedError(`${name} is required`, 'AUTH_MISSING');
  }
  return value;
}

/**
 * The mean of a list of stored percentages, at 1 decimal place.
 *
 * The values are already 2-decimal `Decimal`s from the database, so the mean is
 * taken over the exact stored values and only the *result* is rounded
 * (BR-10.7: no re-derivation from rounded inputs). `null` for an empty list, so
 * the caller can render "—" instead of a zero (BR-10.6).
 *
 * @param {Array<InstanceType<typeof Decimal>>} percentages
 * @returns {number|null}
 */
function averagePercentage(percentages) {
  if (percentages.length === 0) return null;

  const total = percentages.reduce(
    (sum, value) => sum.plus(value),
    new Decimal(0),
  );

  return Number(
    total
      .dividedBy(percentages.length)
      .toDecimalPlaces(1, Decimal.ROUND_HALF_UP),
  );
}

/**
 * The class id an attempt was taken in, from its enrollment.
 *
 * @param {object} attempt
 * @returns {string|null}
 */
function classIdOf(attempt) {
  return attempt.enrollment?.classGroupId ?? null;
}

/**
 * One row of the class table.
 *
 * @param {object} row
 * @param {Map<string, number>} studentsByClass
 * @param {Map<string, {graded: number, percentages: Array}>} attemptsByClass
 * @returns {object}
 */
function toClassRow(row, studentsByClass, attemptsByClass) {
  const attempts = attemptsByClass.get(row.id) ?? {
    graded: 0,
    percentages: [],
  };

  return {
    id: row.id,
    name: row.name,
    students: studentsByClass.get(row.id) ?? 0,
    gradedAttempts: attempts.graded,
    averagePercentage: averagePercentage(attempts.percentages),
  };
}

export class DashboardService {
  /**
   * `GET /api/dashboard/teacher` — every number on the teacher's dashboard.
   *
   * @param {object} params
   * @param {string} params.teacherId from the verified session
   * @param {number} [params.listLimit] how many recent rows to include
   * @returns {Promise<object>}
   */
  static async getTeacherDashboard({
    teacherId,
    listLimit = DEFAULT_LIST_LIMIT,
  } = {}) {
    const teacher = requireId(teacherId, 'teacherId');
    const limit =
      Number.isInteger(listLimit) && listLimit > 0
        ? listLimit
        : DEFAULT_LIST_LIMIT;

    // The teacher's active classes are the population every other query is
    // scoped to (BR-10.2).
    const classes = await prisma.classGroup.findMany({
      where: { teacherId: teacher, status: 'ACTIVE' },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });

    const classIds = classes.map((row) => row.id);

    const [
      enrollments,
      gradedAttempts,
      assessmentsByType,
      draftAssessments,
      pendingAppeals,
      ungradedAttempts,
      recentSubmissions,
      pendingAppealRows,
    ] = await Promise.all([
      // BR-10.2: distinct students with an ACTIVE enrollment in one of these
      // classes. `distinct` is what makes a student in two classes count once.
      prisma.enrollment.findMany({
        where: { status: 'ACTIVE', classGroupId: { in: classIds } },
        select: { classGroupId: true, studentProfileId: true },
        distinct: ['studentProfileId'],
      }),
      // Graded attempts per class, with the stored percentage of the published
      // ones — the only ones BR-10.3 lets an average use.
      prisma.attempt.findMany({
        where: {
          status: 'GRADED',
          enrollment: { classGroupId: { in: classIds } },
        },
        select: {
          enrollment: { select: { classGroupId: true } },
          result: { select: { percentage: true, publishedAt: true } },
        },
      }),
      prisma.assessment.groupBy({
        by: ['type'],
        where: { teacherId: teacher, status: 'PUBLISHED' },
        _count: { _all: true },
      }),
      prisma.assessment.count({
        where: { teacherId: teacher, status: 'DRAFT' },
      }),
      prisma.appeal.count({
        where: {
          status: { in: PENDING_APPEAL_STATUSES },
          attempt: {
            assessmentVersion: { assessment: { teacherId: teacher } },
          },
        },
      }),
      prisma.attempt.count({
        where: {
          status: 'SUBMITTED',
          assessmentVersion: { assessment: { teacherId: teacher } },
        },
      }),
      // BR-10.5 + BR-5.7: newest submissions first, VOID excluded.
      prisma.attempt.findMany({
        where: {
          status: { not: 'VOID' },
          submittedAt: { not: null },
          assessmentVersion: { assessment: { teacherId: teacher } },
        },
        select: {
          id: true,
          submittedAt: true,
          studentProfile: { select: { firstName: true, lastName: true } },
          assessmentVersion: { select: { title: true } },
          result: {
            select: {
              score: true,
              maxScore: true,
              percentage: true,
              publishedAt: true,
            },
          },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
        take: limit,
      }),
      // BR-10.4 statuses, oldest first: a queue is worked oldest-first.
      prisma.appeal.findMany({
        where: {
          status: { in: PENDING_APPEAL_STATUSES },
          attempt: {
            assessmentVersion: { assessment: { teacherId: teacher } },
          },
        },
        select: {
          id: true,
          scope: true,
          createdAt: true,
          studentProfile: { select: { firstName: true, lastName: true } },
          attempt: {
            select: { assessmentVersion: { select: { title: true } } },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
      }),
    ]);

    const studentsByClass = new Map();
    for (const enrollment of enrollments) {
      studentsByClass.set(
        enrollment.classGroupId,
        (studentsByClass.get(enrollment.classGroupId) ?? 0) + 1,
      );
    }

    // `distinct` on the enrollment query already collapsed duplicates, so the
    // total is the number of distinct students, not the number of enrollments.
    const totalStudents = new Set(
      enrollments.map((row) => row.studentProfileId),
    ).size;

    const attemptsByClass = new Map();
    for (const attempt of gradedAttempts) {
      const classId = classIdOf(attempt);
      if (!classId) continue;

      const bucket = attemptsByClass.get(classId) ?? {
        graded: 0,
        percentages: [],
      };

      bucket.graded += 1;
      if (attempt.result?.publishedAt) {
        bucket.percentages.push(attempt.result.percentage);
      }

      attemptsByClass.set(classId, bucket);
    }

    const byType = new Map(
      assessmentsByType.map((row) => [row.type, row._count?._all ?? 0]),
    );

    return {
      totals: {
        classes: classes.length,
        students: totalStudents,
        exercises: byType.get('EXERCISE') ?? 0,
        exams: byType.get('EXAM') ?? 0,
        draftAssessments,
        pendingAppeals,
        ungradedAttempts,
      },
      classes: classes.map((row) =>
        toClassRow(row, studentsByClass, attemptsByClass),
      ),
      recentSubmissions: recentSubmissions.map((row) => ({
        attemptId: row.id,
        studentName: row.studentProfile
          ? `${row.studentProfile.firstName} ${row.studentProfile.lastName}`.trim()
          : '',
        assessmentTitle: row.assessmentVersion?.title ?? '',
        submittedAt: row.submittedAt,
        score: row.result?.score ?? null,
        maxScore: row.result?.maxScore ?? null,
        percentage: row.result?.percentage ?? null,
        published: row.result?.publishedAt != null,
      })),
      pendingAppeals: pendingAppealRows.map((row) => ({
        appealId: row.id,
        studentName: row.studentProfile
          ? `${row.studentProfile.firstName} ${row.studentProfile.lastName}`.trim()
          : '',
        assessmentTitle: row.attempt?.assessmentVersion?.title ?? '',
        scope: row.scope,
        createdAt: row.createdAt,
      })),
    };
  }
}
