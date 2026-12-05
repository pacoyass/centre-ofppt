import prisma from '../../../core/config/prisma.js';
import {
  AppError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { resolveAttemptAvailability } from '../domain/attempt-availability.js';
import { availabilityRefusal, classifyAttempts } from './attempt.service.js';

/**
 * Student-side assessment discovery — `api_contracts.md` § 6 L881-896.
 *
 * Two reads: the list of assessments the student's class was given, and the
 * content of one version so an attempt can be started or resumed.
 *
 * ## What decides, and what only reports
 *
 * Every state in the list comes from `domain/attempt-availability.js`, the same
 * pure resolver `AttemptService.startAttempt` consults. This service computes no
 * availability of its own, reads no clock of its own (`now` is a parameter, so a
 * deadline boundary is testable without a database), and maps a refusal through
 * `availabilityRefusal` so a student sees the same words whether they hit the
 * gate by listing, by opening, or by starting.
 *
 * ## What a student can never see here
 *
 * - **No correctness.** `QuestionOption.isCorrect`, `AcceptedAnswer` and
 *   `gradingConfig` are not selected at all, so there is nothing to hide late.
 * - **No score.** `AttemptResult.score`/`percentage` are never selected; only
 *   `publishedAt` and `id` are, because BR-7.3 decides *whether* a result may be
 *   shown and § 7 owns showing it.
 * - **No other student.** The owner comes from the verified session and is a
 *   predicate of every query; no request field can name a student or a class.
 *
 * ## The enrollment invariant
 *
 * Like `AttemptService`, this service never picks among several active
 * enrollments: zero means "nothing is available to you" for the list, more than
 * one is a data-integrity fault that fails loudly (`500`). Guessing which class
 * the student is acting in would expose another class's assessments.
 */

/** The `AssessmentVersion` fields the list and the content read need. */
const VERSION_SELECT = {
  id: true,
  title: true,
  description: true,
  instructions: true,
  durationMinutes: true,
  openAt: true,
  closeAt: true,
  maxAttempts: true,
  totalPoints: true,
  publishedAt: true,
  assessment: {
    select: { id: true, type: true, status: true, closedAt: true },
  },
  assignedClasses: { select: { classGroupId: true } },
};

/**
 * The attempt facts both reads need.
 *
 * `attemptNumber` and `result.publishedAt` are what `classifyAttempts` reads;
 * `expiresAt` is the resume clock the content read publishes (BR-5.2).
 */
const ATTEMPT_SELECT = {
  id: true,
  assessmentVersionId: true,
  status: true,
  attemptNumber: true,
  expiresAt: true,
  result: { select: { id: true, publishedAt: true } },
};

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
    throw new UnauthorizedError(
      `${name} is required to read this student's assessments`,
      'ATTEMPT_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * The student's one active enrollment, or `null` when there is none.
 *
 * @param {string} studentProfileId
 * @returns {Promise<object|null>}
 * @throws {AppError} when more than one is active
 */
async function loadActiveEnrollment(studentProfileId) {
  const enrollments = await prisma.enrollment.findMany({
    where: { studentProfileId, status: 'ACTIVE' },
    select: {
      id: true,
      classGroupId: true,
      status: true,
      classGroup: { select: { status: true } },
    },
  });

  if (enrollments.length > 1) {
    throw new AppError(
      'StudentAssessmentService: the student holds more than one active enrollment',
      500,
      false,
      'STUDENT_MULTIPLE_ACTIVE_ENROLLMENTS',
    );
  }

  return enrollments[0] ?? null;
}

/**
 * The student's attempts on the given versions, grouped by version.
 *
 * Newest first per version, because `classifyAttempts` reads `attempts[0]` as
 * "the newest" and `ATTEMPT_SELECT` has no ordering of its own.
 *
 * @param {string} studentProfileId
 * @param {string[]} versionIds
 * @returns {Promise<Map<string, object[]>>}
 */
async function readAttemptsByVersion(studentProfileId, versionIds) {
  const byVersion = new Map();

  if (versionIds.length === 0) return byVersion;

  const attempts = await prisma.attempt.findMany({
    where: {
      studentProfileId,
      assessmentVersionId: { in: versionIds },
    },
    select: ATTEMPT_SELECT,
    orderBy: [{ attemptNumber: 'desc' }, { id: 'asc' }],
  });

  for (const attempt of attempts) {
    const rows = byVersion.get(attempt.assessmentVersionId) ?? [];
    rows.push(attempt);
    byVersion.set(attempt.assessmentVersionId, rows);
  }

  return byVersion;
}

/**
 * The availability answer for one version, from stored facts only.
 *
 * @param {{now: Date, version: object, enrollment: object|null,
 *   attempts: object[], isAssigned: boolean}} params
 * @returns {{state: string, canStart: boolean, canResume: boolean,
 *   reasons: string[], facts: object}}
 */
function decide({ now, version, enrollment, attempts, isAssigned }) {
  const facts = classifyAttempts(attempts);

  const availability = resolveAttemptAvailability({
    now,
    assessment: {
      status: version.assessment?.status ?? null,
      closedAt: version.assessment?.closedAt ?? null,
    },
    version: {
      publishedAt: version.publishedAt,
      openAt: version.openAt,
      closeAt: version.closeAt,
      maxAttempts: version.maxAttempts,
    },
    isAssigned,
    enrollment,
    attempts: {
      consumed: facts.consumed,
      inProgress: facts.inProgress,
      hasSettled: facts.hasSettled,
      resultPublished: facts.resultPublished,
    },
  });

  return { ...availability, facts };
}

/**
 * The live attempt for a version: the one to resume if it exists, otherwise the
 * newest non-`VOID` row.
 *
 * @param {object[]} attempts newest first
 * @param {object} facts
 * @returns {object|null}
 */
function liveAttempt(attempts, facts) {
  return (
    attempts.find((attempt) => attempt.status === 'IN_PROGRESS') ??
    facts.existing ??
    null
  );
}

export class StudentAssessmentService {
  /**
   * `GET /api/student/assessments` — everything this student may act on.
   *
   * Every published version assigned to the student's active class is listed
   * with its contract state, including the ones they can no longer start: the
   * five states exist so a closed assessment is *reported* rather than hidden,
   * and the UI groups them.
   *
   * Ordering is by publication, newest first — the database's own order, so this
   * layer states no product preference about which assessment a student should
   * care about. The UI sorts by state, which is where that belongs.
   *
   * @param {object} params
   * @param {string} params.studentProfileId from the verified session
   * @param {Date} [params.now] the server clock
   * @returns {Promise<{items: object[], total: number, serverTime: Date}>}
   * @throws {UnauthorizedError} when the identifier is unusable
   * @throws {AppError} when the enrollment invariant is violated
   */
  static async listAvailableAssessments({
    studentProfileId,
    now = new Date(),
  } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const enrollment = await loadActiveEnrollment(owner);

    // No active class: nothing is assigned to this student, and the answer is an
    // empty list rather than a refusal — the surface itself is available.
    if (!enrollment) return { items: [], total: 0, serverTime: now };

    const assignments = await prisma.assessmentVersionClass.findMany({
      where: {
        classGroupId: enrollment.classGroupId,
        // A draft is never listed, whatever else is true of it (§ 4.4.1).
        version: { publishedAt: { not: null } },
      },
      select: { version: { select: VERSION_SELECT } },
      orderBy: [{ version: { publishedAt: 'desc' } }, { versionId: 'asc' }],
    });

    const attemptsByVersion = await readAttemptsByVersion(
      owner,
      assignments.map((assignment) => assignment.version.id),
    );

    const items = assignments.map((assignment) => {
      const version = assignment.version;
      const attempts = attemptsByVersion.get(version.id) ?? [];

      const isAssigned = version.assignedClasses.some(
        (row) => row.classGroupId === enrollment.classGroupId,
      );

      const { state, facts } = decide({
        now,
        version,
        enrollment,
        attempts,
        isAssigned,
      });

      const live = liveAttempt(attempts, facts);
      const published = attempts.find(
        (attempt) => attempt.result?.publishedAt != null,
      );

      return {
        assessmentId: version.assessment.id,
        versionId: version.id,
        type: version.assessment.type,
        title: version.title,
        totalPoints: version.totalPoints,
        durationMinutes: version.durationMinutes,
        openAt: version.openAt,
        closeAt: version.closeAt,
        state,
        // The student's own row, so the UI can resume or report on it. Null when
        // there is no attempt at all.
        attemptId: live?.id ?? null,
        // Only a published result is named. BR-7.3 keeps an unpublished score
        // invisible, and an id that exists is already information the student is
        // not entitled to before publication.
        resultId: published?.result?.id ?? null,
        serverTime: now,
      };
    });

    return { items, total: items.length, serverTime: now };
  }

  /**
   * `GET /api/student/assessments/:versionId` — the content an attempt needs.
   *
   * Readable when the student may start the version **or** already holds an
   * attempt on it: BR-5/§ 11 keep a live attempt open even after the class or
   * the assessment is archived, so a resume must not be refused by the
   * start-gate. Everything else answers the documented refusal.
   *
   * @param {object} params
   * @param {string} params.studentProfileId from the verified session
   * @param {string} params.versionId
   * @param {Date} [params.now] the server clock
   * @returns {Promise<object>}
   * @throws {UnauthorizedError} when an identifier is unusable
   * @throws {NotFoundError} when the version does not exist
   * @throws {ForbiddenError} when the version is not this student's to open
   */
  static async getAssessmentContentForStudent({
    studentProfileId,
    versionId,
    now = new Date(),
  } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const id = requireId(versionId, 'versionId');

    const version = await prisma.assessmentVersion.findUnique({
      where: { id },
      select: {
        ...VERSION_SELECT,
        questions: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            type: true,
            prompt: true,
            points: true,
            // Labels and keys only: `isCorrect` is not selected, so the answer
            // key cannot leak through a serializer mistake later either.
            options: {
              orderBy: { position: 'asc' },
              select: { id: true, key: true, label: true },
            },
          },
        },
      },
    });

    if (!version) throw new NotFoundError('Assessment not found');

    const enrollment = await loadActiveEnrollment(owner);
    const attemptsByVersion = await readAttemptsByVersion(owner, [id]);
    const attempts = attemptsByVersion.get(id) ?? [];

    const isAssigned =
      enrollment !== null &&
      version.assignedClasses.some(
        (row) => row.classGroupId === enrollment.classGroupId,
      );

    const { state, reasons, facts } = decide({
      now,
      version,
      enrollment,
      attempts,
      isAssigned,
    });

    const live = liveAttempt(attempts, facts);

    // An existing attempt may always be read back, whatever the gate says now.
    if (!live && state !== 'AVAILABLE') {
      throw availabilityRefusal(reasons);
    }

    return {
      assessmentId: version.assessment.id,
      versionId: version.id,
      type: version.assessment.type,
      title: version.title,
      description: version.description,
      instructions: version.instructions,
      durationMinutes: version.durationMinutes,
      totalPoints: version.totalPoints,
      openAt: version.openAt,
      closeAt: version.closeAt,
      state,
      attemptId: live?.id ?? null,
      expiresAt: live?.expiresAt ?? null,
      serverTime: now,
      questions: version.questions.map((question) => ({
        id: question.id,
        position: question.position,
        type: question.type,
        prompt: question.prompt,
        points: question.points,
        options: question.options.map((option) => ({
          id: option.id,
          key: option.key,
          label: option.label,
        })),
      })),
    };
  }
}
