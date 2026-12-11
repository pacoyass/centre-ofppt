import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import { collectLengthViolations } from '../domain/authoring-limits.js';
import {
  ANSWER_KIND,
  normalizeAcceptedAnswer,
} from '../domain/normalization.js';
import { CHOICE_TYPES, COMMAND_TYPES } from '../schemas/question.schemas.js';

/**
 * Which normalization policy a question type needs.
 *
 * `business_rules.md` § 6.2 governs text and § 6.6 governs commands; choice
 * questions compare option ids, so they carry no text to normalize.
 *
 * @param {string} type
 * @returns {string} one of `ANSWER_KIND`
 */
function answerKind(type) {
  if (COMMAND_TYPES.includes(type)) return ANSWER_KIND.COMMAND;
  if (CHOICE_TYPES.includes(type)) return ANSWER_KIND.CHOICE;
  return ANSWER_KIND.TEXT;
}

/**
 * The `AcceptedAnswer` rows for a question, with both columns filled.
 *
 * `value` is the teacher's text, untouched — it is what they read back and edit.
 * `normalizedValue` is the canonical form grading will compare, derived from the
 * same text under the question's own policy.
 *
 * @param {object} params
 * @param {string} params.questionId
 * @param {Array<{ value: string }>} params.acceptedAnswers
 * @param {string} params.type question type, used to pick the policy
 * @param {Record<string, unknown>} [params.gradingConfig]
 * @returns {Array<object>} `createMany` payload
 */
function acceptedAnswerRows({
  questionId,
  acceptedAnswers,
  type,
  gradingConfig,
}) {
  const kind = answerKind(type);

  return acceptedAnswers.map((entry, index) => ({
    questionId,
    value: entry.value,
    normalizedValue: normalizeAcceptedAnswer({
      kind,
      value: entry.value,
      gradingConfig,
    }),
    position: index + 1,
    isPrimary: index === 0,
  }));
}

/**
 * Questions — the content of a draft version.
 *
 * ## Where they live
 *
 * A question belongs to an `AssessmentVersion`, not to the assessment
 * (`database_schema.md` § 2.10). This module only ever touches the version that
 * is still a draft: a published version is immutable (BR-4.10), so every write
 * path here first proves the assessment is `DRAFT`.
 *
 * ## Position
 *
 * `@@unique([versionId, position])` means two questions cannot share a slot. A
 * new question is appended at `max(position) + 1`, which keeps the ordering
 * dense and never collides; deleting one leaves a gap, which is harmless because
 * every read orders by `position`.
 *
 * ## Total points
 *
 * `AssessmentVersion.totalPoints` is the sum of the question points. It is
 * recomputed after every mutation inside the same transaction, so the number a
 * publish later snapshots can never lag behind the questions it describes.
 */

const QUESTION_SELECT = {
  id: true,
  position: true,
  type: true,
  prompt: true,
  points: true,
  gradingConfig: true,
  explanation: true,
  createdAt: true,
  options: {
    orderBy: { position: 'asc' },
    select: {
      key: true,
      label: true,
      isCorrect: true,
      position: true,
    },
  },
  accepted: {
    orderBy: { position: 'asc' },
    select: { value: true, position: true, isPrimary: true },
  },
};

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
 * Resolves the draft version of an owned assessment.
 *
 * One read answers three questions at once: does it exist, is it mine, and is it
 * still editable. A published or archived assessment is refused here rather than
 * deeper, so no write path can reach an immutable version.
 *
 * @param {string} teacherId
 * @param {string} assessmentId
 * @param {object} [client]
 * @returns {Promise<{assessmentId: string, versionId: string}>}
 * @throws {NotFoundError|ConflictError}
 */
async function loadDraftVersion(teacherId, assessmentId, client = prisma) {
  const assessment = await client.assessment.findFirst({
    where: { id: assessmentId, teacherId },
    select: {
      id: true,
      status: true,
      // Read here, and returned, so a caller that has to care about the kind does not
      // read the assessment a second time. Only `createQuestion` cares.
      kind: true,
      versions: {
        orderBy: { versionNumber: 'desc' },
        take: 1,
        select: { id: true },
      },
    },
  });

  // Another teacher's assessment, and one that does not exist, answer the same
  // 404 — the convention every academic module here follows.
  if (!assessment) throw new NotFoundError('Assessment not found');

  if (assessment.status !== 'DRAFT') {
    throw new ConflictError(
      'Only a draft assessment can be edited',
      'ASSESSMENT_NOT_DRAFT',
    );
  }

  const version = assessment.versions?.[0];
  if (!version) throw new NotFoundError('Assessment not found');

  return {
    assessmentId: assessment.id,
    versionId: version.id,
    kind: assessment.kind ?? null,
  };
}

/**
 * Refuses a question on an assessment whose kind is practical.
 *
 * ## Why this exists in the service
 *
 * The wizard does not show a question editor for a practical assessment, but that is a
 * property of one client. This endpoint is reachable directly, so the rule has to hold
 * where the write happens.
 *
 * ## Why `null` is allowed, and why that is not a guess
 *
 * Every assessment written before the kind column existed has none, and the editor asks
 * its teacher rather than inventing one. Until that answer exists the premise of this
 * refusal — that the assessment is practical — has not been established, so refusing
 * would be the guess. A `null` assessment is therefore accepted here and accepted by the
 * Packet Tracer guard too; the two agree because they read the same column the same way.
 *
 * ## Why only creation is guarded
 *
 * A question can already exist on a practical assessment, by a route nobody has to
 * imagine: an assessment that held questions before its kind was answered, and was then
 * answered "PRACTICAL". Refusing the delete would make that state permanent and leave
 * the teacher with no way to repair it. Creating is what the rule forbids; removing or
 * correcting what is already there is how the rule gets honoured.
 *
 * @param {string|null} kind the assessment's persisted kind
 * @throws {ConflictError} with `ASSESSMENT_KIND_MISMATCH`
 */
function assertKindAllowsQuestions(kind) {
  if (kind === 'PRACTICAL') {
    throw new ConflictError(
      'This is a practical assessment, so it cannot hold questions',
      'ASSESSMENT_KIND_MISMATCH',
    );
  }
}

/**
 * Writes the sum of this version's question points back onto the version.
 *
 * Runs inside the caller's transaction so the total and the questions commit
 * together; a page that renders one without the other is impossible.
 *
 * @param {object} tx
 * @param {string} versionId
 */
async function recomputeTotalPoints(tx, versionId) {
  const questions = await tx.question.findMany({
    where: { versionId },
    select: { points: true },
  });

  const total = questions.reduce((sum, row) => sum + Number(row.points), 0);

  await tx.assessmentVersion.update({
    where: { id: versionId },
    data: { totalPoints: total },
  });
}

/** The next free slot for this version. */
async function nextPosition(tx, versionId) {
  const last = await tx.question.findFirst({
    where: { versionId },
    orderBy: { position: 'desc' },
    select: { position: true },
  });

  return (last?.position ?? 0) + 1;
}

export class QuestionService {
  /**
   * `GET /api/assessments/:assessmentId/draft/questions`.
   *
   * Reads are allowed on a published assessment too — the teacher must be able
   * to see what they published — so this does not require `DRAFT`. Writes do.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @returns {Promise<object[]>}
   */
  static async listQuestions({ teacherId, assessmentId } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    const assessment = await prisma.assessment.findFirst({
      where: { id: assessmentId, teacherId: actingTeacherId },
      select: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    });

    if (!assessment) throw new NotFoundError('Assessment not found');

    const version = assessment.versions?.[0];
    if (!version) return [];

    return prisma.question.findMany({
      where: { versionId: version.id },
      select: QUESTION_SELECT,
      orderBy: { position: 'asc' },
    });
  }

  /**
   * `POST /api/assessments/:assessmentId/draft/questions`.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {object} params.data the validated body
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>} the created question
   */
  /**
   * Refuses authored strings above the owner-set limits, without breaking a
   * config that already holds a longer value.
   *
   * The comparison lives in `domain/authoring-limits.js` because a schema
   * `max()` cannot express it: `PATCH` replaces `gradingConfig` wholesale, so a
   * schema rejection would stop a teacher saving an unrelated change to a
   * question that already carries an over-limit string.
   *
   * @param {object} params
   * @param {object} params.config the incoming `gradingConfig`
   * @param {object} [params.previous] the stored `gradingConfig`
   * @throws {BadRequestError} with `GRADING_CONFIG_TOO_LONG`
   */
  static assertAuthoringLengths({ config, previous }) {
    const violations = collectLengthViolations({ next: config, previous });

    if (violations.length > 0) {
      throw new BadRequestError(
        'Authoring limit exceeded',
        'GRADING_CONFIG_TOO_LONG',
        violations,
      );
    }
  }

  static async createQuestion({ teacherId, assessmentId, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    // A brand-new question has no stored config, so every authored string is
    // judged against the limit directly.
    QuestionService.assertAuthoringLengths({
      config: data.gradingConfig,
      previous: null,
    });

    const created = await prisma.$transaction(async (tx) => {
      const { versionId, kind } = await loadDraftVersion(
        actingTeacherId,
        assessmentId,
        tx,
      );

      // Inside the transaction, before any write: a rejected create must leave no
      // question, no options, no accepted answers and no recomputed total behind.
      assertKindAllowsQuestions(kind);

      const position = await nextPosition(tx, versionId);

      const question = await tx.question.create({
        data: {
          versionId,
          position,
          type: data.type,
          prompt: data.prompt,
          points: data.points,
          // `{}` rather than null: the column is NOT NULL and every type has a
          // defined (possibly empty) config — TRUE_FALSE is `{}`.
          gradingConfig: data.gradingConfig ?? {},
          explanation: data.explanation ?? null,
        },
        select: { id: true },
      });

      if (data.options?.length) {
        await tx.questionOption.createMany({
          data: data.options.map((entry, index) => ({
            questionId: question.id,
            key: entry.key,
            label: entry.label,
            isCorrect: entry.isCorrect ?? false,
            position: index + 1,
          })),
        });
      }

      if (data.acceptedAnswers?.length) {
        await tx.acceptedAnswer.createMany({
          data: acceptedAnswerRows({
            questionId: question.id,
            acceptedAnswers: data.acceptedAnswers,
            type: data.type,
            gradingConfig: data.gradingConfig,
          }),
        });
      }

      await recomputeTotalPoints(tx, versionId);

      return { questionId: question.id, versionId };
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.QUESTION_CREATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        assessmentId,
        questionId: created.questionId,
        type: data.type,
        optionCount: data.options?.length ?? 0,
        acceptedCount: data.acceptedAnswers?.length ?? 0,
      },
    });

    return prisma.question.findFirst({
      where: { id: created.questionId },
      select: QUESTION_SELECT,
    });
  }

  /**
   * `PATCH /api/assessments/:assessmentId/draft/questions/:questionId`.
   *
   * Supplying `options` or `acceptedAnswers` **replaces** that set: the request
   * describes the question as it should now be, not a patch to a list. An
   * omitted set is left alone, so a title-only correction never drops options.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {string} params.questionId
   * @param {object} params.data
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async updateQuestion({
    teacherId,
    assessmentId,
    questionId,
    data,
    actor,
  } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    await prisma.$transaction(async (tx) => {
      const { versionId } = await loadDraftVersion(
        actingTeacherId,
        assessmentId,
        tx,
      );

      const existing = await tx.question.findFirst({
        where: { id: questionId, versionId },
        // `type` and `gradingConfig` are read so a policy change can be applied
        // to answers that are not being replaced in this request.
        select: { id: true, type: true, gradingConfig: true },
      });

      if (!existing) throw new NotFoundError('Question not found');

      // The fields this request changes on the question row itself. Only the
      // scalar columns the schema accepts are assembled here — `options` and
      // `acceptedAnswers` are replaced by their own branches below — and each is
      // copied only when it was supplied, so an omitted field is left alone.
      const patch = {};

      for (const field of ['type', 'prompt', 'points', 'gradingConfig']) {
        if (data[field] !== undefined) patch[field] = data[field];
      }
      if (data.explanation !== undefined) {
        patch.explanation = data.explanation ?? null;
      }

      if (Object.keys(patch).length > 0) {
        // Judged against the stored config, so an over-limit string the teacher
        // merely keeps is grandfathered while any new one is refused. Placed
        // before the write so nothing is persisted on a violation.
        if (patch.gradingConfig !== undefined) {
          QuestionService.assertAuthoringLengths({
            config: patch.gradingConfig,
            previous: existing.gradingConfig,
          });
        }

        await tx.question.update({ where: { id: questionId }, data: patch });
      }

      if (data.options !== undefined) {
        await tx.questionOption.deleteMany({ where: { questionId } });
        if (data.options.length > 0) {
          await tx.questionOption.createMany({
            data: data.options.map((entry, index) => ({
              questionId,
              key: entry.key,
              label: entry.label,
              isCorrect: entry.isCorrect ?? false,
              position: index + 1,
            })),
          });
        }
      }

      // The policy this question will be graded under after this request.
      const effectiveType = patch.type ?? existing.type;
      const effectiveConfig =
        patch.gradingConfig ?? existing.gradingConfig ?? {};

      if (data.acceptedAnswers !== undefined) {
        await tx.acceptedAnswer.deleteMany({ where: { questionId } });
        if (data.acceptedAnswers.length > 0) {
          await tx.acceptedAnswer.createMany({
            data: acceptedAnswerRows({
              questionId,
              acceptedAnswers: data.acceptedAnswers,
              type: effectiveType,
              gradingConfig: effectiveConfig,
            }),
          });
        }
      } else if (
        // The answers themselves were not replaced, but the policy that
        // canonicalises them did. Leaving `normalizedValue` untouched here
        // would grade the next attempt under a policy the teacher just
        // changed, so the stored forms are rebuilt from their authored text.
        patch.gradingConfig !== undefined ||
        patch.type !== undefined
      ) {
        const rows = await tx.acceptedAnswer.findMany({
          where: { questionId },
          select: { id: true, value: true },
          orderBy: { position: 'asc' },
        });

        const kind = answerKind(effectiveType);

        for (const row of rows) {
          await tx.acceptedAnswer.update({
            where: { id: row.id },
            data: {
              normalizedValue: normalizeAcceptedAnswer({
                kind,
                value: row.value,
                gradingConfig: effectiveConfig,
              }),
            },
          });
        }
      }

      await recomputeTotalPoints(tx, versionId);
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.QUESTION_UPDATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        assessmentId,
        questionId,
        fields: Object.keys(data),
      },
    });

    return prisma.question.findFirst({
      where: { id: questionId },
      select: QUESTION_SELECT,
    });
  }

  /**
   * `DELETE /api/assessments/:assessmentId/draft/questions/:questionId`.
   *
   * Allowed on a draft only. `Answer`, `AnswerGrade` and `GradeHistory` all
   * reference a question with `onDelete: Restrict`, so a question that has ever
   * been answered cannot be removed — but those rows can only exist for a
   * published version, which this path already refuses.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {string} params.questionId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<void>}
   */
  static async deleteQuestion({
    teacherId,
    assessmentId,
    questionId,
    actor,
  } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    await prisma.$transaction(async (tx) => {
      const { versionId } = await loadDraftVersion(
        actingTeacherId,
        assessmentId,
        tx,
      );

      const existing = await tx.question.findFirst({
        where: { id: questionId, versionId },
        select: { id: true, position: true },
      });

      if (!existing) throw new NotFoundError('Question not found');

      await tx.question.delete({ where: { id: questionId } });
      await recomputeTotalPoints(tx, versionId);
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.QUESTION_DELETED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { assessmentId, questionId },
    });
  }
}
