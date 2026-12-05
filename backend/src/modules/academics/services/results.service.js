import prisma from '../../../core/config/prisma.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';

/**
 * Results — teacher review and publication, plus the student's published view.
 *
 * `api_contracts.md` § 7 and `business_rules.md` § 7 are the specification:
 * `GET /api/assessments/:assessmentId/submissions`,
 * `GET /api/assessments/:assessmentId/attempts/:attemptId`,
 * `POST /api/assessments/:assessmentId/versions/:versionId/publish-results`,
 * `GET /api/results` and `GET /api/results/:attemptId`.
 *
 * ## Ownership is a predicate, never a check
 *
 * Every teacher read and write carries `teacherId` in its `where`. Another
 * teacher's assessment matches no row at all and answers the same `404` a
 * missing one produces, so an assessment id cannot be probed. The student reads
 * carry `studentProfileId` the same way.
 *
 * ## Publication is one atomic visibility change
 *
 * BR-7.2: publication sets `AttemptResult.publishedAt`, idempotently. It is a
 * single `updateMany` inside one transaction, guarded on
 * `publishedAt = null` **and** on the owning attempt being `GRADED`, so two
 * concurrent publishes cannot both claim a row and an ungraded attempt can never
 * become visible. Nothing about a score is written: this changes who may read a
 * value that already exists.
 *
 * The audit row is written **after** the transaction resolves and **only when
 * something was published**. A repeat call publishes nothing, so it audits
 * nothing (the owner's rule, and the reason `published` is returned rather than
 * assumed).
 *
 * ## What a student may read, and when
 *
 * BR-7.3 is a confirmed rule: nothing about a score leaves the server before
 * `publishedAt`. `getResultForStudent` refuses an unpublished result with `403`
 * and a message that says only that — no partial score, no percentage, no
 * question-level award. The list read filters on `publishedAt: { not: null }`,
 * so an unpublished result is not merely hidden from the payload: it is not
 * selected.
 */

/** Page size bounds shared with the other list endpoints. */
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/** The `resultsVisibility` this endpoint is allowed to publish (BR-7.2). */
const MANUAL_VISIBILITY = 'MANUAL';

/** Statuses whose result is a real, finalised score. */
const GRADED_STATUS = 'GRADED';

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
 * Normalises `page`/`limit` without trusting the caller.
 *
 * @param {{page?: unknown, limit?: unknown}} options
 * @returns {{page: number, limit: number, skip: number}}
 */
function toPagination(options = {}) {
  const page =
    Number.isInteger(options.page) && options.page > 0 ? options.page : 1;
  const rawLimit =
    Number.isInteger(options.limit) && options.limit > 0
      ? options.limit
      : DEFAULT_PAGE_SIZE;

  const limit = Math.min(rawLimit, MAX_PAGE_SIZE);

  return { page, limit, skip: (page - 1) * limit };
}

/**
 * The assessment, only if this teacher owns it.
 *
 * @param {string} teacherId
 * @param {string} assessmentId
 * @param {object} [client]
 * @returns {Promise<{id: string, type: string}>}
 * @throws {NotFoundError} for a missing **or** foreign assessment
 */
async function loadOwnedAssessment(teacherId, assessmentId, client = prisma) {
  const assessment = await client.assessment.findFirst({
    where: { id: assessmentId, teacherId },
    select: { id: true, type: true },
  });

  if (!assessment) throw new NotFoundError('Assessment not found');

  return assessment;
}

/**
 * One attempt's grades, answers and the pinned version content.
 *
 * `correctOptionIds` is selected deliberately: the **teacher** may see the
 * answer key. The student read below never runs this projection.
 */
const REVIEW_SELECT = {
  id: true,
  status: true,
  submittedAt: true,
  expiresAt: true,
  studentProfile: {
    select: { id: true, firstName: true, lastName: true, studentNumber: true },
  },
  assessmentVersion: {
    select: { id: true, title: true, versionNumber: true, totalPoints: true },
  },
  result: {
    select: {
      id: true,
      score: true,
      maxScore: true,
      percentage: true,
      revision: true,
      publishedAt: true,
      computedAt: true,
      gradingEngineVersion: true,
    },
  },
  answers: {
    select: {
      questionId: true,
      textAnswer: true,
      selections: { select: { optionId: true } },
      grade: {
        select: {
          awardedPoints: true,
          maxPoints: true,
          gradingStrategy: true,
          gradingEngineVersion: true,
          breakdown: true,
          source: true,
          gradedAt: true,
        },
      },
      question: {
        select: {
          id: true,
          position: true,
          type: true,
          prompt: true,
          points: true,
          options: {
            orderBy: { position: 'asc' },
            select: {
              id: true,
              key: true,
              label: true,
              isCorrect: true,
              position: true,
            },
          },
        },
      },
    },
  },
  gradeHistory: {
    orderBy: [{ resultRevisionAfter: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      source: true,
      previousScore: true,
      newScore: true,
      reason: true,
      createdAt: true,
      resultRevisionAfter: true,
    },
  },
};

/**
 * Turns one reviewed attempt into the shape both read paths share.
 *
 * One question row per **question of the pinned version that the student
 * answered**, joined with its grade when one exists. An unanswered question is
 * absent from `answers` by design (§ 6.7: `NO_ANSWER` is represented by the
 * absence of a row), so it does not appear here either — the UI must not invent
 * a zero for it.
 *
 * @param {object} attempt
 * @returns {object}
 */
function toReviewDTO(attempt) {
  return {
    attemptId: attempt.id,
    status: attempt.status,
    submittedAt: attempt.submittedAt,
    expiresAt: attempt.expiresAt,
    student: attempt.studentProfile,
    version: attempt.assessmentVersion,
    result: attempt.result,
    questions: attempt.answers.map((answer) => ({
      questionId: answer.questionId,
      position: answer.question.position,
      type: answer.question.type,
      prompt: answer.question.prompt,
      points: answer.question.points,
      textAnswer: answer.textAnswer,
      selectedOptionIds: answer.selections
        .map((selection) => selection.optionId)
        .sort(),
      options: answer.question.options,
      grade: answer.grade
        ? {
            awardedPoints: answer.grade.awardedPoints,
            maxPoints: answer.grade.maxPoints,
            gradingStrategy: answer.grade.gradingStrategy,
            gradingEngineVersion: answer.grade.gradingEngineVersion,
            breakdown: answer.grade.breakdown,
            source: answer.grade.source,
            gradedAt: answer.grade.gradedAt,
          }
        : null,
    })),
    history: attempt.gradeHistory,
  };
}

export class ResultsService {
  /**
   * `GET /api/assessments/:assessmentId/submissions` — the teacher's review list.
   *
   * @param {object} params
   * @param {string} params.teacherId from the verified session
   * @param {string} params.assessmentId
   * @param {{status?: string, classGroupId?: string, search?: string,
   *   page?: number, limit?: number}} [params.options]
   * @returns {Promise<object>}
   */
  static async listSubmissions({ teacherId, assessmentId, options = {} } = {}) {
    const actingTeacherId = requireId(teacherId, 'teacherId');
    const id = requireId(assessmentId, 'assessmentId');

    await loadOwnedAssessment(actingTeacherId, id);

    const { page, limit, skip } = toPagination(options);

    const where = { assessmentVersion: { assessmentId: id } };

    if (options.status) where.status = options.status;
    if (options.classGroupId) {
      where.enrollment = { classGroupId: options.classGroupId };
    }
    if (typeof options.search === 'string' && options.search.trim()) {
      const search = options.search.trim();
      where.studentProfile = {
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
        ],
      };
    }

    const [rows, total] = await Promise.all([
      prisma.attempt.findMany({
        where,
        select: {
          id: true,
          status: true,
          submittedAt: true,
          studentProfile: {
            select: { id: true, firstName: true, lastName: true },
          },
          assessmentVersion: { select: { id: true, versionNumber: true } },
          result: {
            select: {
              score: true,
              maxScore: true,
              percentage: true,
              publishedAt: true,
              revision: true,
            },
          },
        },
        orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.attempt.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        attemptId: row.id,
        student: row.studentProfile,
        status: row.status,
        submittedAt: row.submittedAt,
        // Additive to § 7's example: the review page publishes a *version*, and
        // an assessment can have several. The row names which one it came from so
        // the page never has to guess.
        versionId: row.assessmentVersion?.id ?? null,
        versionNumber: row.assessmentVersion?.versionNumber ?? null,
        score: row.result?.score ?? null,
        maxScore: row.result?.maxScore ?? null,
        percentage: row.result?.percentage ?? null,
        publishedAt: row.result?.publishedAt ?? null,
        resultRevision: row.result?.revision ?? null,
      })),
      total,
      page,
      limit,
      totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
    };
  }

  /**
   * `GET /api/assessments/:assessmentId/attempts/:attemptId` — one submission,
   * with the pinned version content, every answer, its grade and the ledger.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {string} params.attemptId
   * @returns {Promise<object>}
   * @throws {NotFoundError} when the attempt is missing, foreign, or belongs to
   *   another assessment
   */
  static async getSubmissionForTeacher({
    teacherId,
    assessmentId,
    attemptId,
  } = {}) {
    const actingTeacherId = requireId(teacherId, 'teacherId');
    const assessment = requireId(assessmentId, 'assessmentId');
    const id = requireId(attemptId, 'attemptId');

    await loadOwnedAssessment(actingTeacherId, assessment);

    const attempt = await prisma.attempt.findFirst({
      where: { id, assessmentVersion: { assessmentId: assessment } },
      select: REVIEW_SELECT,
    });

    if (!attempt) throw new NotFoundError('Attempt not found');

    return toReviewDTO(attempt);
  }

  /**
   * `POST /api/assessments/:assessmentId/versions/:versionId/publish-results`
   * — make every graded result of a version readable by its student.
   *
   * BR-7.2 and BR-7.1: only a `MANUAL` version is published by a person;
   * `IMMEDIATE` and `AFTER_CLOSE` publish themselves, and a manual call on one of
   * them is refused rather than silently ignored.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {string} params.versionId
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}} [params.actor]
   * @param {Date} [params.now] the publication instant
   * @returns {Promise<{published: number, skipped: number, publishedAt: Date|null}>}
   * @throws {NotFoundError} for a missing or foreign assessment/version
   * @throws {ConflictError} when the version is not manually publishable
   */
  static async publishResults({
    teacherId,
    assessmentId,
    versionId,
    actor,
    now = new Date(),
  } = {}) {
    const actingTeacherId = requireId(teacherId, 'teacherId');
    const assessment = requireId(assessmentId, 'assessmentId');
    const version = requireId(versionId, 'versionId');

    await loadOwnedAssessment(actingTeacherId, assessment);

    const published = await prisma.$transaction(async (tx) => {
      const target = await tx.assessmentVersion.findFirst({
        where: { id: version, assessmentId: assessment },
        select: { id: true, publishedAt: true, resultsVisibility: true },
      });

      if (!target) throw new NotFoundError('Assessment version not found');

      if (!target.publishedAt) {
        // A draft has no graded attempts and nothing to publish; answering 409
        // keeps "not published yet" distinct from "published, nothing to show".
        throw new ConflictError(
          'This version is not published yet',
          'ASSESSMENT_NOT_EDITABLE',
        );
      }

      if (target.resultsVisibility !== MANUAL_VISIBILITY) {
        // BR-7.1: this version publishes itself. No documented code exists for
        // this refusal, so the generic 409 is used rather than a new code.
        throw new ConflictError(
          'Results for this version are published automatically',
        );
      }

      // One atomic visibility change. The guard is `publishedAt: null` **and** a
      // `GRADED` attempt: an ungraded attempt can never be made visible by this
      // call, and a concurrent publish updates nothing rather than
      // double-counting. The graded ids are read first because `updateMany`
      // filters scalars, not relations.
      const graded = await tx.attempt.findMany({
        where: {
          assessmentVersionId: version,
          status: GRADED_STATUS,
          result: { isNot: null },
        },
        select: { id: true },
      });

      const gradedIds = graded.map((row) => row.id);

      const updated = gradedIds.length
        ? await tx.attemptResult.updateMany({
            where: {
              assessmentVersionId: version,
              publishedAt: null,
              attemptId: { in: gradedIds },
            },
            data: { publishedAt: now },
          })
        : { count: 0 };

      const total = await tx.attemptResult.count({
        where: { assessmentVersionId: version },
      });

      return { published: updated.count, skipped: total - updated.count };
    });

    // After the commit, and only for a call that changed something: an
    // idempotent repeat publishes 0 and audits nothing.
    if (published.published > 0) {
      await AuditService.log({
        userId: actor?.userId,
        action: AuditAction.RESULT_PUBLISHED,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        details: {
          assessmentId: assessment,
          versionId: version,
          published: published.published,
          skipped: published.skipped,
        },
      });
    }

    return {
      ...published,
      publishedAt: published.published > 0 ? now : null,
    };
  }

  /**
   * `GET /api/results` — the student's own **published** results.
   *
   * @param {object} params
   * @param {string} params.studentProfileId
   * @param {{page?: number, limit?: number}} [params.options]
   * @returns {Promise<object>}
   */
  static async listResultsForStudent({ studentProfileId, options = {} } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const { page, limit, skip } = toPagination(options);

    // `publishedAt: { not: null }` is the gate, in the query rather than in the
    // serializer: an unpublished row is never loaded, so it cannot leak.
    const where = { studentProfileId: owner, publishedAt: { not: null } };

    const [rows, total] = await Promise.all([
      prisma.attemptResult.findMany({
        where,
        select: {
          id: true,
          attemptId: true,
          score: true,
          maxScore: true,
          percentage: true,
          publishedAt: true,
          revision: true,
          attempt: {
            select: {
              status: true,
              submittedAt: true,
              assessmentVersion: {
                select: { id: true, title: true, versionNumber: true },
              },
            },
          },
        },
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.attemptResult.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        resultId: row.id,
        attemptId: row.attemptId,
        assessmentTitle: row.attempt.assessmentVersion.title,
        versionId: row.attempt.assessmentVersion.id,
        status: row.attempt.status,
        submittedAt: row.attempt.submittedAt,
        score: row.score,
        maxScore: row.maxScore,
        percentage: row.percentage,
        publishedAt: row.publishedAt,
        revision: row.revision,
      })),
      total,
      page,
      limit,
      totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
    };
  }

  /**
   * `GET /api/results/:attemptId` — one result, for its student, once published.
   *
   * @param {object} params
   * @param {string} params.studentProfileId
   * @param {string} params.attemptId
   * @returns {Promise<object>}
   * @throws {NotFoundError} when the attempt is missing, foreign, or has no result
   * @throws {ForbiddenError} when the result exists but is not published
   */
  static async getResultForStudent({ studentProfileId, attemptId } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const id = requireId(attemptId, 'attemptId');

    const attempt = await prisma.attempt.findFirst({
      where: { id, studentProfileId: owner },
      select: {
        id: true,
        status: true,
        submittedAt: true,
        assessmentVersion: {
          select: {
            id: true,
            title: true,
            versionNumber: true,
            totalPoints: true,
          },
        },
        result: {
          select: {
            id: true,
            score: true,
            maxScore: true,
            percentage: true,
            revision: true,
            publishedAt: true,
            computedAt: true,
            gradingEngineVersion: true,
          },
        },
        answers: {
          select: {
            id: true,
            questionId: true,
            textAnswer: true,
            selections: { select: { optionId: true } },
            grade: {
              select: {
                awardedPoints: true,
                maxPoints: true,
                breakdown: true,
                gradingStrategy: true,
              },
            },
            question: {
              select: {
                id: true,
                position: true,
                type: true,
                prompt: true,
                points: true,
                options: {
                  orderBy: { position: 'asc' },
                  select: {
                    id: true,
                    key: true,
                    label: true,
                    isCorrect: true,
                    position: true,
                  },
                },
              },
            },
          },
        },
        gradeHistory: {
          orderBy: [{ resultRevisionAfter: 'asc' }, { createdAt: 'asc' }],
          select: {
            source: true,
            previousScore: true,
            newScore: true,
            reason: true,
            createdAt: true,
          },
        },
      },
    });

    if (!attempt) throw new NotFoundError('Attempt not found');

    // No result at all: the attempt was never graded, so there is nothing to
    // publish and nothing to show. Distinct from "graded but hidden".
    if (!attempt.result) throw new NotFoundError('Result not found');

    // BR-7.3: the only answer for an unpublished result says exactly that. The
    // contract sketches a `{ state: 'NOT_PUBLISHED' }` payload on the 403; the
    // shared envelope has no field for it (only array-shaped `details` survive),
    // so the state is carried by the code path here and documented as deferred.
    if (!attempt.result.publishedAt) {
      throw new ForbiddenError(
        'This result has not been published yet',
        'RESULT_NOT_PUBLISHED',
      );
    }

    return {
      attemptId: attempt.id,
      status: attempt.status,
      submittedAt: attempt.submittedAt,
      version: attempt.assessmentVersion,
      result: attempt.result,
      questions: attempt.answers.map((answer) => ({
        answerId: answer.id,
        questionId: answer.questionId,
        position: answer.question.position,
        type: answer.question.type,
        prompt: answer.question.prompt,
        points: answer.question.points,
        textAnswer: answer.textAnswer,
        selectedOptionIds: answer.selections
          .map((selection) => selection.optionId)
          .sort(),
        // BR-7.4: after publication the answer key and the award are disclosed
        // for auto-graded questions. Nothing here is selected before the
        // `publishedAt` gate above.
        correctOptionIds: answer.question.options
          .filter((option) => option.isCorrect)
          .map((option) => option.id),
        options: answer.question.options.map((option) => ({
          id: option.id,
          key: option.key,
          label: option.label,
          isCorrect: option.isCorrect,
        })),
        awarded: answer.grade?.awardedPoints ?? null,
        maxPoints: answer.grade?.maxPoints ?? null,
        breakdownSummary: null,
        breakdown: answer.grade?.breakdown ?? null,
        gradingStrategy: answer.grade?.gradingStrategy ?? null,
      })),
      history: attempt.gradeHistory,
    };
  }
}
