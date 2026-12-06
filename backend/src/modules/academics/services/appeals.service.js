import { Prisma } from '@prisma/client';

import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  roundHalfUp2,
  toDecimal,
  toDecimalString,
} from '../../../core/utils/serialize.js';

const { Decimal } = Prisma;

/**
 * Appeals — `api_contracts.md` § 8 and `business_rules.md` § 8.
 *
 * `POST /api/appeals`, `GET /api/appeals`, `GET /api/appeals/:appealId` and
 * `PATCH /api/appeals/:appealId`. Message writing (`POST …/messages`) and
 * withdrawal (`POST …/withdraw`) are **not** implemented in this slice; the
 * thread is read from what already exists (`studentMessage`, `decisionMessage`
 * and any stored `AppealMessage` rows), which is what "see the appeal and the
 * conversation" needs.
 *
 * ## Who may see what
 *
 * A student reaches only their own appeals: `studentProfileId` is a predicate of
 * every query, so another student's appeal answers the same `404` a missing one
 * does. A teacher reaches only appeals on assessments they own, resolved through
 * `attempt → assessmentVersion → assessment.teacherId`. `INTERNAL` messages are
 * filtered for students **in the query**, not in the serializer, so they are
 * never loaded for a reader who may not see them.
 *
 * ## The window and the duplicates (BR-8.2, BR-8.4, BR-8.5)
 *
 * An appeal requires a `GRADED`, non-`VOID` attempt whose **result is published**
 * and whose `publishedAt + appealWindowDays` has not passed. Duplicates are
 * refused with `409 APPEAL_ALREADY_OPEN` while a previous one is open. A
 * previous appeal in a terminal state is refused too: **re-appeal is closed by
 * owner decision (2026-12-06) — a decision is final** — and the schema's
 * `@@unique([attemptId, scope, answerId])` enforces the same answer at the
 * storage layer. A `VOID` attempt cannot be appealed at all.
 *
 * ## Changing a score (BR-8.11, BR-8.12, BR-8.17)
 *
 * Acceptance **with** adjustments runs in one transaction that first locks the
 * attempt row (`SELECT … FOR UPDATE`, the mechanism the `Appeal` model's own
 * comment names), then for each adjustment: updates the `AnswerGrade`, recomputes
 * the attempt total from **all** grades, bumps `AttemptResult.revision`, and
 * inserts one `GradeHistory` row with `source = APPEAL_ACCEPTED`, the previous and
 * new values, and the new revision. Nothing is overwritten without that row.
 *
 * **Known schema gap, recorded and not invented:** BR-8.16 also requires
 * `AnswerGrade.previousPoints` and `AttemptResult.previousScore` *on the row*, and
 * neither column exists in `schema.prisma`. The previous values are therefore
 * preserved in `GradeHistory` (which does carry them) and the two-column
 * migration is a proposal in `task.md`, not something this service pretends to
 * have written.
 *
 * ## Audit
 *
 * `APPEAL_SUBMITTED` and `APPEAL_DECIDED` are written **after** the transaction
 * resolves. A rolled-back create or decision writes none, and a decision that
 * changes nothing still audits — it is a decision, not an idempotent read.
 */

/** Statuses a teacher may still decide (BR-8.9). */
const OPEN_STATUSES = Object.freeze(['SUBMITTED', 'UNDER_REVIEW']);

/** The two terminal outcomes a teacher may choose. */
const DECIDABLE_STATUSES = Object.freeze(['ACCEPTED', 'REJECTED']);

/** Appeal scopes (BR-8.1). */
const SCOPES = Object.freeze(['QUESTION', 'OVERALL']);

/** BR-8.5: the student's own explanation. */
const MESSAGE_MIN = 20;
const MESSAGE_MAX = 4000;

/** BR-8.10: the teacher's decision message. */
const DECISION_MAX = 4000;

/** Default page size, matching the other list endpoints. */
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

/** Milliseconds in one day, for the appeal window. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A message in the appeal thread.
 *
 * Owner decision, 2026-12-03: **1–4 000 characters**. The floor is `1` rather
 * than the `20` that bounds `studentMessage`: BR-8.5 governs the explanation that
 * **opens** an appeal, and a reply is a sentence, not an argument. A
 * whitespace-only message trims to empty and is refused by the same bound; the
 * ceiling is the same 4 000 either way, so `MESSAGE_MAX` is shared.
 */
const THREAD_MESSAGE_MIN = 1;

/** The two visibilities (BR-8.15). `INTERNAL` is teacher-only. */
const VISIBILITIES = Object.freeze(['STUDENT_VISIBLE', 'INTERNAL']);

/** The statuses in which the thread is still open (BR-8.6, § 8). */
const THREAD_OPEN_STATUSES = Object.freeze(['SUBMITTED', 'UNDER_REVIEW']);

/** The only status a student may withdraw from — BR-8.6 and § 8 both say so. */
const WITHDRAWABLE_STATUS = 'SUBMITTED';

/**
 * @param {unknown} value
 * @param {string} name
 * @returns {string}
 * @throws {UnauthorizedError}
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
 * @param {{page?: unknown, limit?: unknown}} options
 * @returns {{page: number, limit: number, skip: number}}
 */
function toPagination(options = {}) {
  const page =
    Number.isInteger(options.page) && options.page > 0 ? options.page : 1;
  const raw =
    Number.isInteger(options.limit) && options.limit > 0
      ? options.limit
      : DEFAULT_PAGE_SIZE;

  const limit = Math.min(raw, MAX_PAGE_SIZE);
  return { page, limit, skip: (page - 1) * limit };
}

/**
 * Locks one attempt row for the duration of the transaction.
 *
 * `SELECT … FOR UPDATE` is what the `Appeal` model's comment names for the
 * "one open appeal" check, and BR-8.17 for the decision: two concurrent writers
 * must serialise on the attempt rather than interleave two score changes.
 *
 * @param {object} tx
 * @param {string} attemptId
 * @returns {Promise<void>}
 */
async function lockAttempt(tx, attemptId) {
  await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${attemptId} FOR UPDATE`;
}

/**
 * Loads an appeal with everything a reader may see, for one authorized reader.
 *
 * @param {string} appealId
 * @param {{includeInternal: boolean}} options
 * @param {object} [client]
 * @returns {Promise<object|null>}
 */
function loadAppeal(appealId, { includeInternal }, client = prisma) {
  return client.appeal.findUnique({
    where: { id: appealId },
    select: {
      id: true,
      attemptId: true,
      studentProfileId: true,
      scope: true,
      answerId: true,
      questionId: true,
      status: true,
      studentMessage: true,
      decisionMessage: true,
      decidedAt: true,
      createdAt: true,
      updatedAt: true,
      resolutionGradeHistoryId: true,
      studentProfile: { select: { id: true, firstName: true, lastName: true } },
      question: { select: { id: true, position: true, prompt: true } },
      // § 8: "the disputed answer with grade breakdown". Only a `QUESTION`
      // appeal has one (`answerId` is null for `OVERALL`), and the relation is
      // null-safe for that case. Every field here is the student's own work and
      // the grade it received — the appeal can only exist on a **published**
      // result (BR-8.2), so BR-7.4 has already made all of it disclosable.
      answer: {
        select: {
          id: true,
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
        },
      },
      attempt: {
        select: {
          id: true,
          status: true,
          submittedAt: true,
          assessmentVersion: {
            select: {
              id: true,
              title: true,
              versionNumber: true,
              assessment: { select: { id: true, teacherId: true } },
            },
          },
          // The context an appeal is argued against. The numbers inside are
          // withheld by the serializer unless the result is published, so this
          // read cannot leak a score even if an unpublished appeal ever existed.
          result: {
            select: {
              score: true,
              maxScore: true,
              percentage: true,
              revision: true,
              publishedAt: true,
            },
          },
        },
      },
      // INTERNAL messages are excluded **in the query** for a student reader, so
      // they are never loaded rather than filtered later.
      messages: {
        where: includeInternal ? {} : { visibility: 'STUDENT_VISIBLE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          body: true,
          visibility: true,
          authorSide: true,
          createdAt: true,
        },
      },
    },
  });
}

/**
 * Refuses a reader who does not own the appeal, without disclosing that it
 * exists.
 *
 * @param {object} appeal
 * @param {{studentProfileId?: string|null, teacherId?: string|null}} actor
 * @throws {NotFoundError}
 */
function assertCanRead(appeal, actor) {
  const owner = actor?.studentProfileId;
  const teacher = actor?.teacherId;

  const isOwner = owner != null && appeal.studentProfileId === owner;
  const isOwningTeacher =
    teacher != null &&
    appeal.attempt.assessmentVersion.assessment.teacherId === teacher;

  if (!isOwner && !isOwningTeacher) {
    throw new NotFoundError('Appeal not found');
  }
}

/**
 * The actions the caller may take on this appeal.
 *
 * @param {object} appeal
 * @param {{studentProfileId?: string|null, teacherId?: string|null}} actor
 * @returns {{canDecide: boolean, canWithdraw: boolean}}
 */
function allowedActionsFor(appeal, actor) {
  const open = OPEN_STATUSES.includes(appeal.status);

  return {
    canDecide:
      open &&
      actor?.teacherId != null &&
      appeal.attempt.assessmentVersion.assessment.teacherId === actor.teacherId,
    // Withdrawal is documented (BR-8.6) but `POST …/withdraw` is not part of this
    // Withdrawal is the student's own act and only from `SUBMITTED` (BR-8.6,
    // § 8). The flag mirrors the service's own rule, so the UI never offers a
    // button the request would refuse.
    canWithdraw:
      appeal.status === WITHDRAWABLE_STATUS &&
      actor?.studentProfileId != null &&
      appeal.studentProfileId === actor.studentProfileId,
  };
}

export class AppealsService {
  /**
   * `POST /api/appeals` — a student appeals one answer or the whole attempt.
   *
   * @param {object} params
   * @param {string} params.studentProfileId from the verified session
   * @param {string} params.attemptId
   * @param {'QUESTION'|'OVERALL'} params.scope
   * @param {string|null} [params.answerId] required for `QUESTION`
   * @param {string} params.message the student's explanation (BR-8.5)
   * @param {Date} [params.now]
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async createAppeal({
    studentProfileId,
    attemptId,
    scope,
    answerId = null,
    message,
    now = new Date(),
    actor,
  } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const attempt = requireId(attemptId, 'attemptId');

    if (!SCOPES.includes(scope)) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        { field: 'scope', message: 'Choose QUESTION or OVERALL' },
      ]);
    }

    if (scope === 'QUESTION' && !answerId) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'answerId',
          message: 'An answer is required for a question appeal',
        },
      ]);
    }

    if (scope === 'OVERALL' && answerId) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        { field: 'answerId', message: 'An overall appeal takes no answer' },
      ]);
    }

    const text = typeof message === 'string' ? message.trim() : '';

    if (text.length < MESSAGE_MIN || text.length > MESSAGE_MAX) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'message',
          message: `Explain your appeal in ${MESSAGE_MIN}–${MESSAGE_MAX} characters`,
        },
      ]);
    }

    const created = await prisma.$transaction(async (tx) => {
      await lockAttempt(tx, attempt);

      const row = await tx.attempt.findUnique({
        where: { id: attempt },
        select: {
          id: true,
          status: true,
          studentProfileId: true,
          assessmentVersion: { select: { id: true, appealWindowDays: true } },
          result: { select: { id: true, publishedAt: true } },
        },
      });

      // Another student's attempt and a missing one answer the same 404.
      if (!row || row.studentProfileId !== owner) {
        throw new NotFoundError('Attempt not found');
      }

      if (row.status === 'VOID') {
        throw new ForbiddenError('This attempt cannot be appealed');
      }

      if (row.status !== 'GRADED') {
        throw new ForbiddenError('This attempt has not been graded yet');
      }

      if (!row.result) throw new NotFoundError('Result not found');

      if (!row.result.publishedAt) {
        throw new ForbiddenError(
          'This result has not been published yet',
          'RESULT_NOT_PUBLISHED',
        );
      }

      // BR-8.2/BR-8.3: `[publishedAt, publishedAt + appealWindowDays]`.
      const closesAt = new Date(
        row.result.publishedAt.getTime() +
          (row.assessmentVersion.appealWindowDays ?? 0) * DAY_MS,
      );

      if (now.getTime() > closesAt.getTime()) {
        throw new ForbiddenError(
          'The appeal window for this result is closed',
          'APPEAL_WINDOW_CLOSED',
        );
      }

      // BR-8.4. `answerId` is part of the key for a question appeal; for OVERALL
      // it is null and PostgreSQL would treat every null as distinct, so the
      // check is explicit for both scopes.
      const previous = await tx.appeal.findMany({
        where: { attemptId: attempt, scope, answerId: answerId ?? null },
        select: { id: true, status: true },
      });

      const open = previous.find((row2) => OPEN_STATUSES.includes(row2.status));

      if (open) {
        throw new ConflictError(
          'An appeal is already open for this',
          'APPEAL_ALREADY_OPEN',
        );
      }

      if (previous.length > 0) {
        // Owner decision 2026-12-06 (closing O-12): a decision is final. There is
        // no re-appeal and no teacher-facing toggle, so the 409 carries the whole
        // explanation.
        throw new ConflictError(
          'A previous appeal on this was already decided, and a decision is final',
        );
      }

      let questionId = null;

      if (scope === 'QUESTION') {
        const answer = await tx.answer.findFirst({
          where: { id: answerId, attemptId: attempt },
          select: {
            id: true,
            questionId: true,
            grade: { select: { id: true } },
          },
        });

        if (!answer) throw new NotFoundError('Answer not found');

        if (!answer.grade) {
          // Nothing was graded for it, so there is no grade to dispute.
          throw new ConflictError('This answer has no grade to appeal');
        }

        questionId = answer.questionId;
      }

      return tx.appeal.create({
        data: {
          attemptId: attempt,
          studentProfileId: owner,
          scope,
          answerId: answerId ?? null,
          questionId,
          status: 'SUBMITTED',
          studentMessage: text,
        },
        select: { id: true },
      });
    });

    // After the commit: the notification UC-05 asks for, then the audit row.
    // A notification failure must not turn a created appeal into an error.
    try {
      await AppealsService.#notifyTeacher(created.id);
    } catch {
      // Deliberately swallowed: the appeal exists, which is the fact that
      // matters. The audit row below is the record of it.
    }

    await AuditService.log({
      userId: actor?.userId,
      action: AuditAction.APPEAL_SUBMITTED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { appealId: created.id, attemptId: attempt, scope },
    });

    return loadAppeal(created.id, { includeInternal: false });
  }

  /**
   * Notifies the owning teacher that an appeal was filed (UC-05 postcondition).
   *
   * Imported lazily so this service does not depend on the auth module's whole
   * graph at load time.
   *
   * @param {string} appealId
   * @returns {Promise<void>}
   */
  static async #notifyTeacher(appealId) {
    const appeal = await prisma.appeal.findUnique({
      where: { id: appealId },
      select: {
        attemptId: true,
        attempt: {
          select: {
            assessmentVersion: {
              select: {
                title: true,
                assessment: { select: { teacherId: true } },
              },
            },
          },
        },
      },
    });

    const teacherId = appeal?.attempt.assessmentVersion.assessment.teacherId;
    if (!teacherId) return;

    const { NotificationService } = await import(
      '../../auth/services/notification.service.js'
    );

    await NotificationService.create(teacherId, {
      type: 'IN_APP',
      title: 'New grade appeal',
      body: `An appeal was filed on “${appeal.attempt.assessmentVersion.title}”.`,
      metadata: { appealId, attemptId: appeal.attemptId },
    });
  }

  /**
   * `GET /api/appeals` — role-scoped: a student sees their own, a teacher the
   * appeals on assessments they own.
   *
   * @param {object} params
   * @param {{studentProfileId?: string|null, teacherId?: string|null}} params.actor
   * @param {{status?: string, assessmentId?: string, scope?: string,
   *   page?: number, limit?: number}} [params.options]
   * @returns {Promise<object>}
   */
  static async listAppeals({ actor, options = {} } = {}) {
    const owner = actor?.studentProfileId ?? null;
    const teacher = actor?.teacherId ?? null;

    if (!owner && !teacher) {
      throw new UnauthorizedError(
        'Authentication is required to list appeals',
        'AUTH_MISSING',
      );
    }

    const { page, limit, skip } = toPagination(options);
    const where = {};

    // The scope of the list is the caller's identity, never a request field.
    if (owner) where.studentProfileId = owner;
    if (teacher) {
      where.attempt = {
        assessmentVersion: { assessment: { teacherId: teacher } },
      };
    }

    if (options.status) where.status = options.status;
    if (options.scope) where.scope = options.scope;
    if (options.assessmentId) {
      where.attempt = {
        ...(where.attempt ?? {}),
        assessmentVersion: {
          ...(where.attempt?.assessmentVersion ?? {}),
          assessmentId: options.assessmentId,
        },
      };
    }

    const [rows, total] = await Promise.all([
      prisma.appeal.findMany({
        where,
        select: {
          id: true,
          attemptId: true,
          scope: true,
          status: true,
          createdAt: true,
          decidedAt: true,
          studentProfile: {
            select: { id: true, firstName: true, lastName: true },
          },
          question: { select: { id: true, position: true, prompt: true } },
          attempt: {
            select: {
              assessmentVersion: { select: { title: true, id: true } },
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.appeal.count({ where }),
    ]);

    return {
      items: rows.map((row) => ({
        appealId: row.id,
        attemptId: row.attemptId,
        scope: row.scope,
        status: row.status,
        createdAt: row.createdAt,
        decidedAt: row.decidedAt,
        assessmentTitle: row.attempt.assessmentVersion.title,
        versionId: row.attempt.assessmentVersion.id,
        question: row.question,
        // A student already knows who they are; the name is for the teacher's
        // list. It is the student's own row either way.
        student: owner ? null : row.studentProfile,
      })),
      total,
      page,
      limit,
      totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
    };
  }

  /**
   * `GET /api/appeals/:appealId` — one appeal, its thread and allowed actions.
   *
   * @param {object} params
   * @param {{studentProfileId?: string|null, teacherId?: string|null}} params.actor
   * @param {string} params.appealId
   * @returns {Promise<object>}
   */
  static async getAppeal({ actor, appealId } = {}) {
    const id = requireId(appealId, 'appealId');

    const appeal = await loadAppeal(id, { includeInternal: false });

    if (!appeal) throw new NotFoundError('Appeal not found');

    assertCanRead(appeal, actor);

    const isTeacher =
      actor?.teacherId != null &&
      appeal.attempt.assessmentVersion.assessment.teacherId === actor.teacherId;

    // A teacher reading the thread also sees the INTERNAL notes; the student read
    // above did not even load them.
    const withInternal = isTeacher
      ? await loadAppeal(id, { includeInternal: true })
      : appeal;

    return {
      appeal: withInternal,
      actions: allowedActionsFor(appeal, actor),
    };
  }

  /**
   * `PATCH /api/appeals/:appealId` — the teacher's decision.
   *
   * @param {object} params
   * @param {string} params.teacherId from the verified session
   * @param {string} params.appealId
   * @param {'ACCEPTED'|'REJECTED'} params.status
   * @param {string} params.decisionMessage required (BR-8.10)
   * @param {Array<{answerId: string, awardedPoints: string|number,
   *   reason?: string}>} [params.adjustments] required for `ACCEPTED` when the
   *   score changes (BR-8.11)
   * @param {Date} [params.now]
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async decideAppeal({
    teacherId,
    appealId,
    status,
    decisionMessage,
    adjustments = [],
    now = new Date(),
    actor,
  } = {}) {
    const teacher = requireId(teacherId, 'teacherId');
    const id = requireId(appealId, 'appealId');

    if (!DECIDABLE_STATUSES.includes(status)) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        { field: 'status', message: 'Choose ACCEPTED or REJECTED' },
      ]);
    }

    const decision =
      typeof decisionMessage === 'string' ? decisionMessage.trim() : '';

    if (decision.length === 0 || decision.length > DECISION_MAX) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'decisionMessage',
          message: `An explanation of 1–${DECISION_MAX} characters is required`,
        },
      ]);
    }

    const changes = Array.isArray(adjustments) ? adjustments : [];

    if (changes.length > 0 && status !== 'ACCEPTED') {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'adjustments',
          message: 'Only an accepted appeal can change a score',
        },
      ]);
    }

    const outcome = await prisma.$transaction(async (tx) => {
      const appeal = await tx.appeal.findUnique({
        where: { id },
        select: {
          id: true,
          attemptId: true,
          status: true,
          answerId: true,
          questionId: true,
          scope: true,
          attempt: {
            select: {
              id: true,
              status: true,
              studentProfileId: true,
              assessmentVersionId: true,
              assessmentVersion: {
                select: {
                  totalPoints: true,
                  assessment: { select: { teacherId: true } },
                },
              },
              result: {
                select: {
                  id: true,
                  score: true,
                  maxScore: true,
                  revision: true,
                  // BR-8.16: read so a later decision leaves the first
                  // decision's snapshot exactly as it was written.
                  previousScore: true,
                },
              },
            },
          },
        },
      });

      if (!appeal) throw new NotFoundError('Appeal not found');

      // Ownership before any state check: a foreign appeal is a 404, not a 409.
      if (appeal.attempt.assessmentVersion.assessment.teacherId !== teacher) {
        throw new NotFoundError('Appeal not found');
      }

      // Serialise concurrent decisions and concurrent score changes on the same
      // attempt (BR-8.17).
      await lockAttempt(tx, appeal.attemptId);

      const fresh = await tx.appeal.findUnique({
        where: { id },
        select: { status: true },
      });

      if (!fresh || !OPEN_STATUSES.includes(fresh.status)) {
        throw new ConflictError(
          'This appeal can no longer be decided',
          'APPEAL_NOT_DECIDABLE',
        );
      }

      const previousScore = appeal.attempt.result
        ? toDecimal(appeal.attempt.result.score)
        : new Decimal(0);
      const maxScore = appeal.attempt.result
        ? toDecimal(appeal.attempt.result.maxScore)
        : toDecimal(appeal.attempt.assessmentVersion.totalPoints);

      let historyId = null;
      let newScore = previousScore;

      if (status === 'ACCEPTED' && changes.length > 0) {
        if (!appeal.attempt.result) {
          throw new ConflictError('This attempt has no result to adjust');
        }

        const revisionAfter = appeal.attempt.result.revision + 1;

        // The decision's changes, collected before any ledger row exists: the
        // totals a row must carry are the decision's FINAL ones, so the score is
        // computed after every award is applied rather than while they are.
        const recorded = [];

        for (const change of changes) {
          const answerId = requireId(change?.answerId, 'adjustment.answerId');
          if (
            change?.awardedPoints === undefined ||
            change?.awardedPoints === null
          ) {
            throw new BadRequestError(
              'Invalid request data',
              'VALIDATION_FAILED',
              [
                {
                  field: 'adjustments',
                  message: 'Every adjustment needs awardedPoints',
                },
              ],
            );
          }

          const awarded = roundHalfUp2(toDecimal(change.awardedPoints));

          const grade = await tx.answerGrade.findFirst({
            where: { answerId, attemptId: appeal.attemptId },
            select: {
              id: true,
              questionId: true,
              awardedPoints: true,
              maxPoints: true,
              previousPoints: true,
            },
          });

          if (!grade) throw new NotFoundError('Answer grade not found');

          const maxPoints = toDecimal(grade.maxPoints);

          if (awarded.isNegative() || awarded.greaterThan(maxPoints)) {
            throw new BadRequestError(
              'Invalid request data',
              'VALIDATION_FAILED',
              [
                {
                  field: 'adjustments',
                  message: `Awarded points must be between 0 and ${toDecimalString(maxPoints)}`,
                },
              ],
            );
          }

          await tx.answerGrade.update({
            where: { id: grade.id },
            data: {
              awardedPoints: awarded,
              // BR-8.16: the FIRST appeal-driven change records the original
              // award; a later decision leaves an existing snapshot untouched.
              previousPoints: grade.previousPoints ?? grade.awardedPoints,
              source: 'APPEAL_ACCEPTED',
              lastModifiedAt: now,
              lastModifiedByUserId: teacher,
            },
          });

          recorded.push({
            answerId,
            questionId: grade.questionId,
            previousPoints: toDecimal(grade.awardedPoints),
            newPoints: awarded,
            reason:
              typeof change?.reason === 'string' && change.reason.trim()
                ? change.reason.trim()
                : decision,
          });
        }

        // The decision's final total, recomputed from **all** the attempt's grades
        // after every award is applied (BR-6.4: recompute, never add a delta).
        const grades = await tx.answerGrade.findMany({
          where: { attemptId: appeal.attemptId },
          select: { awardedPoints: true },
        });

        newScore = roundHalfUp2(
          grades.reduce(
            (total, row) => total.plus(toDecimal(row.awardedPoints)),
            new Decimal(0),
          ),
        );

        // One ledger row per grade change (BR-8.12). Every row of this decision
        // carries the same revision and the same before/after attempt totals
        // (owner decision, 2026-12-03); the per-answer points stay per row.
        for (const entry of recorded) {
          const history = await tx.gradeHistory.create({
            data: {
              attemptId: appeal.attemptId,
              answerId: entry.answerId,
              questionId: entry.questionId,
              studentProfileId: appeal.attempt.studentProfileId,
              assessmentVersionId: appeal.attempt.assessmentVersionId,
              source: 'APPEAL_ACCEPTED',
              previousPoints: entry.previousPoints,
              newPoints: entry.newPoints,
              previousScore,
              newScore,
              resultRevisionAfter: revisionAfter,
              reason: entry.reason,
              actorUserId: teacher,
              appealId: appeal.id,
            },
            select: { id: true },
          });

          // BR-8.13: the decision anchors its FIRST row; the rest are reachable
          // through `GradeHistory.appealId`.
          historyId ??= history.id;
        }

        await tx.attemptResult.update({
          where: { id: appeal.attempt.result.id },
          data: {
            score: newScore,
            percentage: maxScore.isZero()
              ? new Decimal(0)
              : roundHalfUp2(newScore.dividedBy(maxScore).times(100)),
            revision: { increment: 1 },
            // BR-8.16, set once: the attempt's first appeal-driven "before".
            previousScore: appeal.attempt.result.previousScore ?? previousScore,
          },
        });
      }

      await tx.appeal.update({
        where: { id },
        data: {
          status,
          decisionMessage: decision,
          decidedAt: now,
          decidedByUserId: teacher,
          resolutionGradeHistoryId: historyId,
        },
      });

      return {
        scoreChanged: !newScore.equals(previousScore),
        previousScore,
        newScore,
        historyId,
      };
    });

    // After the commit, always: a decision is an event even when it changed no
    // score (BR-8.11 allows accepting without one).
    await AuditService.log({
      userId: actor?.userId ?? teacher,
      action: AuditAction.APPEAL_DECIDED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        appealId: id,
        status,
        scoreChanged: outcome.scoreChanged,
        gradeHistoryId: outcome.historyId,
      },
    });

    return {
      appeal: await loadAppeal(id, { includeInternal: true }),
      scoreChanged: outcome.scoreChanged,
      previousScore: outcome.previousScore,
      newScore: outcome.newScore,
      gradeHistoryId: outcome.historyId,
    };
  }

  /**
   * `POST /api/appeals/:appealId/messages` — add one message to the thread.
   *
   * ## Who writes what
   *
   * `authorSide` and the author's identity come from the **session**, never the
   * body: a student reaches this method only as `STUDENT`, a teacher only as
   * `TEACHER`, and no field in the request can claim otherwise.
   *
   * A student's message is always `STUDENT_VISIBLE` — asking for `INTERNAL` is
   * refused rather than silently downgraded, so a caller never believes it wrote
   * something it did not. The teacher may choose either (BR-8.15), and an
   * `INTERNAL` note is never returned to a student: the read path filters those
   * rows in the query, so they are not even loaded for that reader.
   *
   * ## The thread closes with the appeal
   *
   * Both sides may write only while the appeal is `SUBMITTED` or `UNDER_REVIEW`
   * (§ 8: `409 APPEAL_NOT_DECIDABLE` in terminal states). The status is re-read
   * **inside** the transaction, after the attempt row lock, so a message cannot
   * slip in behind a teacher's decision that is committing at the same moment.
   *
   * ## Not audited
   *
   * Messages are conversation, not academic records: BR-0.7 and NFR-09 name
   * publish, grade, override and appeal **decisions**. Writing one row per reply
   * would bury the ledger that those events exist to make readable.
   *
   * @param {object} params
   * @param {{studentProfileId?: string|null, teacherId?: string|null,
   *   userId?: string}} params.actor resolved from the verified session
   * @param {string} params.appealId
   * @param {string} params.body
   * @param {'STUDENT_VISIBLE'|'INTERNAL'} [params.visibility]
   * @param {Date} [params.now]
   * @returns {Promise<object>} the created message
   */
  static async addMessage({
    actor,
    appealId,
    body,
    visibility = 'STUDENT_VISIBLE',
    now = new Date(),
  } = {}) {
    const id = requireId(appealId, 'appealId');
    const authorUserId = requireId(actor?.userId, 'userId');

    const text = typeof body === 'string' ? body.trim() : '';

    if (text.length < THREAD_MESSAGE_MIN || text.length > MESSAGE_MAX) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'body',
          message: `A message must be ${THREAD_MESSAGE_MIN}–${MESSAGE_MAX} characters`,
        },
      ]);
    }

    if (!VISIBILITIES.includes(visibility)) {
      throw new BadRequestError('Invalid request data', 'VALIDATION_FAILED', [
        {
          field: 'visibility',
          message: 'Choose STUDENT_VISIBLE or INTERNAL',
        },
      ]);
    }

    const created = await prisma.$transaction(async (tx) => {
      const appeal = await tx.appeal.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          attemptId: true,
          studentProfileId: true,
          attempt: {
            select: {
              assessmentVersion: {
                select: { assessment: { select: { teacherId: true } } },
              },
            },
          },
        },
      });

      if (!appeal) throw new NotFoundError('Appeal not found');

      const isOwner =
        actor?.studentProfileId != null &&
        appeal.studentProfileId === actor.studentProfileId;
      const isOwningTeacher =
        actor?.teacherId != null &&
        appeal.attempt.assessmentVersion.assessment.teacherId ===
          actor.teacherId;

      // A foreign appeal is the same 404 a missing one gives.
      if (!isOwner && !isOwningTeacher) {
        throw new NotFoundError('Appeal not found');
      }

      const authorSide = isOwningTeacher ? 'TEACHER' : 'STUDENT';

      // Only a teacher may write an internal note (BR-8.15). Refused rather than
      // downgraded: a caller must not believe it wrote something it did not.
      if (authorSide === 'STUDENT' && visibility === 'INTERNAL') {
        throw new ForbiddenError('Only a teacher can write an internal note');
      }

      // Serialise against a decision or a withdrawal on this appeal.
      await lockAttempt(tx, appeal.attemptId);

      // Re-read inside the transaction, after the lock: the status the decision
      // writes is the one that decides whether this message is still allowed.
      const fresh = await tx.appeal.findUnique({
        where: { id },
        select: { status: true },
      });

      if (!fresh || !THREAD_OPEN_STATUSES.includes(fresh.status)) {
        throw new ConflictError(
          'This appeal can no longer receive messages',
          'APPEAL_NOT_DECIDABLE',
        );
      }

      return tx.appealMessage.create({
        data: {
          appealId: id,
          authorUserId,
          authorSide,
          body: text,
          visibility,
          createdAt: now,
        },
        select: {
          id: true,
          body: true,
          visibility: true,
          authorSide: true,
          createdAt: true,
        },
      });
    });

    return created;
  }

  /**
   * `POST /api/appeals/:appealId/withdraw` — the student takes the appeal back.
   *
   * ## Only while it is still `SUBMITTED`
   *
   * BR-8.6 (*"may withdraw while `SUBMITTED`"*) and § 8 (*"Only from
   * `SUBMITTED`"*) both say it, so an appeal the teacher has opened for review
   * can no longer be withdrawn by the student. Anything other than `SUBMITTED`
   * answers `409 APPEAL_NOT_WITHDRAWABLE` — the code the owner ratified
   * (2026-12-03); it did not previously exist.
   *
   * ## `WITHDRAWN` is terminal and frees nothing
   *
   * The row is updated, never deleted: `Attempt`, `Answer` and the ledger stay
   * untouched, and `@@unique([attemptId, scope, answerId])` still holds — so the
   * same scope cannot be appealed again. That matches the owner decision of
   * 2026-12-06 (closing O-12): a decision is final, there is no re-appeal and no
   * teacher toggle, and `createAppeal` refuses it explicitly. Withdrawal changes
   * no grade, so it also
   * writes **no** `GradeHistory` row and leaves `decisionMessage`/`decidedAt`/
   * `decidedByUserId` `NULL`: those columns mean *a teacher decided*, and a
   * withdrawal is not a decision.
   *
   * ## Race with a decision
   *
   * The attempt row lock plus a compare-and-set on `status = 'SUBMITTED'` mean a
   * decision and a withdrawal cannot both succeed: whichever commits first moves
   * the status, and the other's CAS affects no row and is refused.
   *
   * @param {object} params
   * @param {string} params.studentProfileId from the verified session
   * @param {string} params.appealId
   * @param {{userId?: string, ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>} the withdrawn appeal, as its student sees it
   */
  static async withdrawAppeal({ studentProfileId, appealId, actor } = {}) {
    const owner = requireId(studentProfileId, 'studentProfileId');
    const id = requireId(appealId, 'appealId');

    await prisma.$transaction(async (tx) => {
      const appeal = await tx.appeal.findUnique({
        where: { id },
        select: {
          id: true,
          status: true,
          attemptId: true,
          studentProfileId: true,
        },
      });

      // Another student's appeal and a missing one answer the same 404.
      if (!appeal || appeal.studentProfileId !== owner) {
        throw new NotFoundError('Appeal not found');
      }

      await lockAttempt(tx, appeal.attemptId);

      const fresh = await tx.appeal.findUnique({
        where: { id },
        select: { status: true },
      });

      if (!fresh || fresh.status !== WITHDRAWABLE_STATUS) {
        throw new ConflictError(
          'This appeal can no longer be withdrawn',
          'APPEAL_NOT_WITHDRAWABLE',
        );
      }

      // Compare-and-set on the status this request read: a decision that commits
      // first makes this affect no row, and the refusal above is what the caller
      // sees.
      const updated = await tx.appeal.updateMany({
        where: { id, status: WITHDRAWABLE_STATUS },
        data: { status: 'WITHDRAWN' },
      });

      if (updated.count !== 1) {
        throw new ConflictError(
          'This appeal can no longer be withdrawn',
          'APPEAL_NOT_WITHDRAWABLE',
        );
      }
    });

    // After the commit, and only for a withdrawal that actually happened.
    await AuditService.log({
      userId: actor?.userId,
      action: AuditAction.APPEAL_WITHDRAWN,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { appealId: id },
    });

    return loadAppeal(id, { includeInternal: false });
  }
}
