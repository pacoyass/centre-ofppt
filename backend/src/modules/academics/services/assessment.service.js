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
import { PacketTracerService } from '../../packet-tracer/services/packet-tracer.service.js';
import {
  ANSWER_KIND,
  normalizeAcceptedAnswer,
} from '../domain/normalization.js';
import { CHOICE_TYPES, COMMAND_TYPES } from '../schemas/question.schemas.js';

/**
 * Turns a Packet Tracer publication block into a sentence a teacher can act on.
 *
 * The reason codes come from `authorisePublication`, and each one needs a
 * different next step — press Test, wait, re-test after an edit — so they must
 * not collapse into a single "not validated". Returns a generic sentence for an
 * unknown code rather than leaking the code itself, which would tell a teacher
 * nothing.
 *
 * @param {string|null} reason
 * @returns {string}
 */
function packetTracerPublishMessage(reason) {
  switch (reason) {
    case 'NO_TEST_RUN':
      return 'Run the Packet Tracer test before publishing this exam.';
    case 'TEST_NOT_PASSED':
      return 'The last Packet Tracer test did not pass. Fix the network and run the test again.';
    case 'ARTIFACT_MISSING':
      return 'The validated Packet Tracer file is no longer available. Run the test again.';
    case 'TEST_STALE':
      return 'The exam changed after the last successful Packet Tracer test. Run the test again.';
    case 'PACKET_TRACER_TEMPLATE_MISSING':
      return 'This exam describes a practical network but has no Packet Tracer template. Select a template, then test and publish.';
    default:
      return 'This exam has a Packet Tracer part that is not validated yet.';
  }
}

/**
 * The normalization policy a question type is graded under.
 *
 * Mirrors `business_rules.md` § 6.2 (text) and § 6.6 (commands); a choice
 * question compares option ids and carries no text.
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
 * Assessments — the code behind `assessments:read` / `assessments:write`.
 *
 * ## Shape
 *
 * An `Assessment` is the thing a teacher owns: a `type` (`EXERCISE` or `EXAM`)
 * and a lifecycle `status`. Its content lives on `AssessmentVersion`, created
 * with it at version 1. The split is what lets a published version stay frozen
 * while a new draft is prepared, so nothing here edits a version in place once
 * it has been published.
 *
 * ## Ownership
 *
 * Every entry point resolves the assessment through `loadOwned`, which filters
 * on `teacherId` as part of the read. Another teacher's assessment matches no
 * row and answers the same `404` as a missing one — the convention the class,
 * student and enrollment modules already use, and the one `api_contracts.md`
 * documents for this family of endpoints.
 */

const TERMINAL_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  ARCHIVED: 'ARCHIVED',
});

/**
 * The only attempt allowance this MVP implements — BR-5.5.
 *
 * `AttemptService` keeps its own copy of this number because it must refuse the
 * same value at runtime for versions published before this rule existed; the two
 * refusals deliberately carry **different** codes, because one is a publish
 * precondition (`400`) and the other is a runtime integrity guard (`500`).
 */
const SUPPORTED_MAX_ATTEMPTS = 1;

/**
 * The projection every assessment read uses.
 *
 * An allow-list rather than `include`. `versions` is ordered newest-first and
 * limited to one, so the current version is the first entry and no caller has
 * to sort. `assignedClasses` reaches the class through a nested select, which
 * Prisma resolves in one extra query for the whole page — not per row.
 */
const ASSESSMENT_SELECT = {
  id: true,
  type: true,
  /// Read so the update can answer "already set" without a second query, and so the
  /// serializer can tell a legacy row from an answered one.
  kind: true,
  status: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  versions: {
    orderBy: { versionNumber: 'desc' },
    take: 1,
    select: {
      id: true,
      versionNumber: true,
      title: true,
      description: true,
      instructions: true,
      durationMinutes: true,
      openAt: true,
      closeAt: true,
      maxAttempts: true,
      totalPoints: true,
      publishedAt: true,
      // Read only to decide whether the Packet Tracer gate applies at all. An
      // exam without a practical part must not pay for a second query — every
      // existing assessment is in that position — and the publish path below
      // skips the gate entirely when this is null.
      packetTracerTemplateId: true,
      assignedClasses: {
        select: {
          classGroup: { select: { id: true, name: true, code: true } },
        },
      },
    },
  },
};

/**
 * @param {string} teacherId
 * @returns {string}
 * @throws {UnauthorizedError} when the acting teacher is missing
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
 * Resolves an assessment that this teacher owns.
 *
 * @param {string} teacherId
 * @param {string} assessmentId
 * @param {object} [client] a transaction client, when one is already open
 * @returns {Promise<object>} the raw row, selected through `ASSESSMENT_SELECT`
 * @throws {NotFoundError} when it does not exist or belongs to someone else
 */
async function loadOwned(teacherId, assessmentId, client = prisma) {
  const assessment = await client.assessment.findFirst({
    where: { id: assessmentId, teacherId },
    select: ASSESSMENT_SELECT,
  });

  if (!assessment) throw new NotFoundError('Assessment not found');
  return assessment;
}

/** The current version of a row shaped by `ASSESSMENT_SELECT`. */
const currentVersion = (assessment) => assessment.versions?.[0] ?? null;

/**
 * Refuses a switch to theoretical while the draft version still holds a Packet Tracer
 * template.
 *
 * ## The state this prevents
 *
 * A legacy assessment is written with `kind = NULL`, and while that is true it may
 * legitimately be given a template — the Packet Tracer guard reads `NULL` as "not answered"
 * and lets it through. Its teacher then answers the kind question. Answering it
 * "THEORETICAL" would leave an assessment that is theoretical and carries a Packet Tracer
 * configuration, which is exactly what the guards on the question and Packet Tracer paths
 * exist to keep apart. Neither of those can see it: the state is created by the answer
 * itself.
 *
 * ## Why the value is read from the row
 *
 * The template is read from `assessment_versions`, never from `data`. The update schema does
 * not carry `packetTracerTemplateId` at all, so a client could not supply one — and trusting
 * a body here would let a request that mentions no template look like an assessment that has
 * none.
 *
 * @param {object} tx the transaction client
 * @param {string} versionId the draft version whose template must be absent
 * @returns {Promise<void>}
 * @throws {ConflictError} with `ASSESSMENT_KIND_MISMATCH`
 */
async function assertNoPacketTracerTemplate(tx, versionId) {
  // `SELECT … FOR UPDATE` is what `lockAttempt` in `appeals.service.js` and the same
  // statement in `grading.service.js` use, for the same reason: the row is read under the
  // lock rather than before it, so a template written by a transaction that is already in
  // flight is waited for and then seen, instead of being missed. See the note on
  // `updateAssessment` for the window this does not close.
  const rows = await tx.$queryRaw`
    SELECT "packetTracerTemplateId" AS template_id
    FROM assessment_versions
    WHERE id = ${versionId}
    FOR UPDATE
  `;

  if (rows?.[0]?.template_id != null) {
    throw new ConflictError(
      'This assessment has a Packet Tracer template, so it cannot become theoretical',
      'ASSESSMENT_KIND_MISMATCH',
    );
  }
}

/**
 * Verifies every class belongs to the acting teacher.
 *
 * One `count` over the whole set rather than a read per id, and a single
 * leak-free answer: an id that is missing and an id that belongs to another
 * teacher both produce `Class not found`.
 *
 * @param {string} teacherId
 * @param {string[]} classGroupIds already de-duplicated
 * @returns {Promise<void>}
 * @throws {NotFoundError} when any id is not owned
 */
async function assertOwnedClasses(teacherId, classGroupIds) {
  if (classGroupIds.length === 0) return;

  const owned = await prisma.classGroup.count({
    where: { id: { in: classGroupIds }, teacherId },
  });

  if (owned !== classGroupIds.length) {
    throw new NotFoundError('Class not found');
  }
}

/**
 * The publish validation list — `business_rules.md` § 4.2, all ten documented
 * rules plus the MVP allowance of BR-5.5 (rule 11, which § 4.2 does not list).
 *
 * Each violation carries the machine-readable `code` the API contract names
 * (`NO_CLASS_ASSIGNED`, `QUESTION_UNGRADEABLE`, …), so a caller can branch
 * without parsing prose. Nothing is published unless every rule passes: the
 * whole point of a validation *list* is that the teacher sees everything wrong
 * at once rather than one error per round trip.
 *
 * @param {object} version the current version, with its assigned classes
 * @param {object[]} questions every question of that version, options included
 * @param {Date} now
 * @returns {Array<{code: string, message: string, questionId?: string}>}
 */
export function collectPublishViolations(version, questions, now) {
  const violations = [];

  // 1. Title non-empty.
  if (!version.title || version.title.trim().length === 0) {
    violations.push({ code: 'TITLE_REQUIRED', message: 'A title is required' });
  }

  // 2. At least one question.
  if (questions.length === 0) {
    violations.push({
      code: 'NO_QUESTIONS',
      message: 'Add at least one question before publishing',
    });
  }

  const CHOICE = ['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE'];
  const COMMAND = ['POWERSHELL', 'LINUX_SHELL', 'CISCO_CLI'];

  for (const question of questions) {
    const config = question.gradingConfig ?? {};
    const options = question.options ?? [];
    const correct = options.filter((option) => option.isCorrect);
    const acceptedCount = (question.accepted ?? []).length;

    // 3. A registered grading strategy for the type.
    const strategyOk = (() => {
      if (CHOICE.includes(question.type)) {
        if (question.type === 'TRUE_FALSE') return true;
        return (
          ['ALL_OR_NOTHING', 'PROPORTIONAL'].includes(config.partialCredit) &&
          ['NONE', 'SUBTRACT_PER_WRONG'].includes(config.distractorPenalty)
        );
      }
      if (question.type === 'SHORT_TEXT') {
        return config.matchMode === 'EXACT_AFTER_NORMALIZATION';
      }
      if (COMMAND.includes(question.type)) {
        return ['EXACT_ONE_OF', 'TOKEN_GROUPS'].includes(config.matchMode);
      }
      return false;
    })();

    if (!strategyOk) {
      violations.push({
        code: 'QUESTION_UNGRADEABLE',
        message: `Question ${question.position} has no grading strategy for ${question.type}`,
        questionId: question.id,
      });
    }

    // 4. Choice questions: option count and correct-option rules (§ 2.11).
    if (CHOICE.includes(question.type)) {
      if (question.type === 'TRUE_FALSE') {
        if (options.length !== 2) {
          violations.push({
            code: 'QUESTION_OPTIONS_INVALID',
            message: `Question ${question.position} must have exactly two options`,
            questionId: question.id,
          });
        }
      } else if (options.length < 2) {
        violations.push({
          code: 'QUESTION_OPTIONS_INVALID',
          message: `Question ${question.position} needs at least two options`,
          questionId: question.id,
        });
      }

      if (question.type === 'MULTIPLE_CHOICE') {
        if (correct.length < 1) {
          violations.push({
            code: 'QUESTION_NO_CORRECT_OPTION',
            message: `Question ${question.position} needs at least one correct option`,
            questionId: question.id,
          });
        }
      } else if (correct.length !== 1) {
        violations.push({
          code: 'QUESTION_CORRECT_OPTION_COUNT',
          message: `Question ${question.position} needs exactly one correct option`,
          questionId: question.id,
        });
      }
    }

    // 5. Written answers: a literal answer, or a token-group config.
    const groups = Array.isArray(config.groups) ? config.groups : [];
    const groupMode = config.matchMode === 'TOKEN_GROUPS' && groups.length > 0;

    if (!CHOICE.includes(question.type) && acceptedCount === 0 && !groupMode) {
      violations.push({
        code: 'QUESTION_UNGRADEABLE',
        message: `Question ${question.position} needs an accepted answer or a token-group config`,
        questionId: question.id,
      });
    }

    // 6. Token groups must be able to reach full credit.
    if (groupMode) {
      const sum = groups.reduce(
        (total, group) => total + Number(group.points ?? 0),
        0,
      );
      if (Math.round(sum * 100) !== Math.round(Number(question.points) * 100)) {
        violations.push({
          code: 'QUESTION_GROUPS_POINTS_MISMATCH',
          message: `Question ${question.position}: token groups sum to ${sum}, but the question is worth ${Number(question.points)}`,
          questionId: question.id,
        });
      }
    }
  }

  // 7. At least one class assigned (BR-4.8: publishing makes the version
  //    visible *to assigned classes*).
  if ((version.assignedClasses ?? []).length === 0) {
    violations.push({
      code: 'NO_CLASS_ASSIGNED',
      message: 'Assign at least one class before publishing',
    });
  }

  // 8. A sane availability window.
  if (version.openAt && version.closeAt && version.closeAt <= version.openAt) {
    violations.push({
      code: 'AVAILABILITY_WINDOW_INVALID',
      message: 'The closing time must be after the opening time',
    });
  }

  if (
    version.durationMinutes !== null &&
    version.durationMinutes !== undefined &&
    (version.durationMinutes < 1 || version.durationMinutes > 600)
  ) {
    violations.push({
      code: 'DURATION_OUT_OF_RANGE',
      message: 'Duration must be between 1 and 600 minutes',
    });
  }

  // 9. A window that has already closed cannot be opened for publication.
  if (version.closeAt && version.closeAt <= now) {
    violations.push({
      code: 'WINDOW_ALREADY_CLOSED',
      message: 'The availability window has already closed',
    });
  }

  // 10. Full credit must exist.
  if (Number(version.totalPoints) <= 0) {
    violations.push({
      code: 'NO_TOTAL_POINTS',
      message: 'The questions must be worth more than zero in total',
    });
  }

  // 11. The MVP allowance (BR-5.5). Exactly one attempt is supported.
  //
  //     This refuses; it does **not** overwrite. `maxAttempts` is a field the
  //     teacher set through `PATCH /api/assessments/:assessmentId`, so publishing
  //     is the last moment they can correct it — silently rewriting it would
  //     publish terms they never agreed to, and the stored value would no longer
  //     describe the version that was actually published. The value is therefore
  //     read and reported, never mutated.
  //
  //     The code differs from `ASSESSMENT_MAX_ATTEMPTS_UNSUPPORTED` on purpose:
  //     that one is the runtime guard in `AttemptService` (`500`), which protects
  //     students against versions published before this rule existed. This one is
  //     a publish precondition and answers through the `400` violation list.
  if (version.maxAttempts !== SUPPORTED_MAX_ATTEMPTS) {
    violations.push({
      code: 'MAX_ATTEMPTS_UNSUPPORTED',
      message: `Publishing requires exactly ${SUPPORTED_MAX_ATTEMPTS} attempt, but this version allows ${version.maxAttempts}`,
    });
  }

  return violations;
}

export class AssessmentService {
  /**
   * `GET /api/assessments` — the teacher's own assessments.
   *
   * @param {object} params
   * @param {string} params.teacherId acting teacher, from `req.user.userId`
   * @param {{page?: number, limit?: number, status?: string, type?: string,
   *   search?: string}} [params.options]
   * @returns {Promise<{items: object[], total: number, page: number, limit: number}>}
   */
  static async listAssessments({ teacherId, options = {} } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    const { page = 1, limit = 20, status = 'ALL', type, search } = options;

    const where = { teacherId: actingTeacherId };

    // `ALL` is a real filter value, not an implicit fallback — the same
    // convention the class list uses.
    if (status !== 'ALL') where.status = status;
    if (type) where.type = type;

    if (search) {
      // The title lives on the version, so the match is on any version. An
      // assessment whose current title differs from an older one still matches
      // on either, which is what a teacher searching for a word expects.
      where.versions = {
        some: { title: { contains: search, mode: 'insensitive' } },
      };
    }

    const [assessments, total] = await Promise.all([
      prisma.assessment.findMany({
        where,
        select: ASSESSMENT_SELECT,
        // Deterministic: most recently touched first, with the primary key as
        // the tie-breaker so two rows written in the same instant cannot swap
        // places between pages.
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.assessment.count({ where }),
    ]);

    return { items: assessments, total, page, limit };
  }

  /**
   * `POST /api/assessments` — create the assessment and its first version.
   *
   * One transaction: an assessment with no version has no title and could never
   * be rendered, so the two are never separable.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {object} params.data the validated body
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>} the created assessment
   */
  static async createAssessment({ teacherId, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    // De-duplicated before the ownership count: a repeated id would otherwise
    // make `owned` smaller than the array and fail as "not owned".
    const classGroupIds = [...new Set(data.classGroupIds ?? [])];
    await assertOwnedClasses(actingTeacherId, classGroupIds);

    const created = await prisma.$transaction(async (tx) => {
      const assessment = await tx.assessment.create({
        data: {
          teacherId: actingTeacherId,
          type: data.type,
          // Chosen up front and never changed afterwards: it decides which steps the
          // wizard shows, and the two kinds hold records the other forbids.
          kind: data.kind,
        },
        select: { id: true },
      });

      const version = await tx.assessmentVersion.create({
        data: {
          assessmentId: assessment.id,
          versionNumber: 1,
          title: data.title,
          description: data.description ?? null,
          instructions: data.instructions ?? null,
          durationMinutes: data.durationMinutes ?? null,
          openAt: data.openAt ?? null,
          closeAt: data.closeAt ?? null,
          ...(data.maxAttempts === undefined
            ? {}
            : { maxAttempts: data.maxAttempts }),
          // No questions exist yet, so the ceiling starts at zero and grows as
          // questions are added. Sending a made-up total would make every
          // percentage wrong later.
          totalPoints: 0,
          createdByUserId: actingTeacherId,
        },
        select: { id: true },
      });

      if (classGroupIds.length > 0) {
        await tx.assessmentVersionClass.createMany({
          data: classGroupIds.map((classGroupId) => ({
            versionId: version.id,
            classGroupId,
            assignedByUserId: actingTeacherId,
          })),
        });
      }

      return assessment;
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_CREATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        assessmentId: created.id,
        type: data.type,
        kind: data.kind,
        classGroupCount: classGroupIds.length,
      },
    });

    return loadOwned(actingTeacherId, created.id);
  }

  /**
   * `GET /api/assessments/:assessmentId`.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @returns {Promise<object>}
   */
  static async getAssessment({ teacherId, assessmentId } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    return loadOwned(actingTeacherId, assessmentId);
  }

  /**
   * `PATCH /api/assessments/:assessmentId` — correct a draft.
   *
   * Only a `DRAFT` may be edited. A published version is frozen: changing its
   * title, window or attempt ceiling after students may have opened it would
   * rewrite the terms of an assessment already in flight.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {object} params.data the validated body
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async updateAssessment({ teacherId, assessmentId, data, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    if (assessment.status !== TERMINAL_STATUS.DRAFT) {
      throw new ConflictError(
        'Only a draft assessment can be edited',
        'ASSESSMENT_NOT_DRAFT',
      );
    }

    const version = currentVersion(assessment);

    if (!version) {
      throw new NotFoundError('Assessment not found');
    }

    // Only the keys the schema allowed. `undefined` means "not supplied", so a
    // partial body never clears a field it never mentioned.
    const patch = {};
    for (const field of [
      'title',
      'description',
      'instructions',
      'durationMinutes',
      'openAt',
      'closeAt',
      'maxAttempts',
    ]) {
      if (data[field] !== undefined) patch[field] = data[field];
    }

    /*
     * Both writes in one transaction, and the kind is the guard inside it.
     *
     * The version patch and the kind answer are one edit from the teacher's side, so a
     * failure between them would leave a save that half happened. The kind is also a
     * compare-and-swap: `kind: null` in the predicate is the same value the read matched
     * on, and `updateMany` reports whether it matched. Two answers arriving together
     * therefore produce one winner and one `0` — rather than the second overwriting the
     * first while both report success — and an already-answered assessment is refused
     * with a conflict that rolls the version patch back with it.
     *
     * A second answer is refused rather than ignored: silently keeping the first would let
     * a teacher believe a conversion happened, and performing one would have to decide what
     * becomes of the records the new kind forbids — questions on one side, a Packet Tracer
     * configuration on the other.
     *
     * ## Order inside the transaction, and why the checks come before the patch
     *
     * Both kind checks run before the version patch, so a refused answer issues no write at
     * all rather than issuing one and rolling it back. Immutability is checked first because
     * "already answered" is a property of the assessment and is independent of what its
     * version holds — an assessment that already has a kind must answer `IMMUTABLE` whether
     * or not a template is present.
     *
     * ## Race safety, and the window that remains
     *
     * **Closed.** `packetTracerTemplateId` is written by exactly one statement in this
     * codebase — `PacketTracerService.updateSetting` — and never by `updateAssessment`,
     * whose patch is built from an explicit allow-list that does not include it. So no
     * concurrent call to *this* method can change the value this check reads, and the
     * compare-and-swap already guarantees only one kind answer wins. The row is also read
     * under `FOR UPDATE`, so a template write that is still uncommitted when the lock is
     * taken is waited for and then seen.
     *
     * **Open, and not fixable from here.** `updateSetting` reads the kind and writes the
     * template without holding a lock across the two. A call that has already read
     * `kind = NULL`, and whose `UPDATE` starts after this transaction commits, blocks on the
     * row lock, proceeds once this transaction releases it, and stores the template against
     * an assessment that is now theoretical. Closing that needs `updateSetting` to hold the
     * same lock across its own guard and write — a change to a guard that is already
     * completed and out of scope here. It is reported rather than claimed.
     */
    await prisma.$transaction(async (tx) => {
      if (data.kind !== undefined) {
        if (assessment.kind !== null) {
          throw new ConflictError(
            'This assessment already has a type, and it cannot be changed',
            'ASSESSMENT_KIND_IMMUTABLE',
          );
        }

        if (data.kind === 'THEORETICAL') {
          await assertNoPacketTracerTemplate(tx, version.id);
        }
      }

      await tx.assessmentVersion.update({
        where: { id: version.id },
        data: patch,
      });

      if (data.kind === undefined) return;

      const { count } = await tx.assessment.updateMany({
        where: { id: assessmentId, teacherId: actingTeacherId, kind: null },
        data: { kind: data.kind },
      });

      if (count !== 1) {
        throw new ConflictError(
          'This assessment already has a type, and it cannot be changed',
          'ASSESSMENT_KIND_IMMUTABLE',
        );
      }
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_UPDATED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: {
        assessmentId,
        fields: Object.keys(patch),
      },
    });

    return loadOwned(actingTeacherId, assessmentId);
  }

  /**
   * `POST /api/assessments/:assessmentId/publish` — `DRAFT` → `PUBLISHED`.
   *
   * Requires at least one assigned class. An assessment nobody is enrolled on
   * cannot be taken by anyone, so publishing one would produce a live record
   * with no audience — a state no later step could repair without unpublishing.
   * **This rule is a decision, not a documented requirement**; it is recorded
   * as such for the owner to confirm.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async publishAssessment({ teacherId, assessmentId, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    if (assessment.status === TERMINAL_STATUS.PUBLISHED) {
      throw new ConflictError(
        'This assessment is already published',
        'ASSESSMENT_ALREADY_PUBLISHED',
      );
    }

    if (assessment.status === TERMINAL_STATUS.ARCHIVED) {
      throw new ConflictError(
        'An archived assessment cannot be published',
        'ASSESSMENT_ARCHIVED',
      );
    }

    const version = currentVersion(assessment);

    if (!version) throw new NotFoundError('Assessment not found');

    // The whole § 4.2 list, evaluated together: a teacher sees every problem at
    // once instead of one per attempt. Nothing is written when any rule fails.
    const questions = await prisma.question.findMany({
      where: { versionId: version.id },
      select: {
        id: true,
        position: true,
        type: true,
        points: true,
        gradingConfig: true,
        options: { select: { isCorrect: true } },
        accepted: { select: { id: true, value: true } },
      },
      orderBy: { position: 'asc' },
    });

    const violations = collectPublishViolations(version, questions, new Date());

    // The Packet Tracer gate (D16–D18). A version that declares a practical part
    // may only be published on the strength of a *current* passing test: the
    // latest run must have PASSED, must carry an artifact, and must have
    // validated the exact specification still on the version. A teacher who
    // tested and then edited the topology lands here, which is the whole point of
    // binding a run to a definition hash.
    //
    // Skipped entirely when the version has no template: a written exam has no
    // practical part, and making it pay for a second query plus a filesystem
    // check would add a failure mode where there is nothing to validate.
    if (version.packetTracerTemplateId) {
      // Resolved before the transaction, not inside it: it reads the artifact
      // store, and a filesystem round-trip must not hold a row lock.
      const practical = await PacketTracerService.assertPublishable(version.id);
      if (!practical.authorised) {
        violations.push({
          code: 'PACKET_TRACER_NOT_VALIDATED',
          message: packetTracerPublishMessage(practical.reason),
        });
      }
    }

    if (violations.length > 0) {
      // `400`, not `409`: the request is not conflicting with current state, it
      // is asking to publish something that is not yet publishable. The per-item
      // codes are the ones the API contract names.
      throw new BadRequestError(
        'Publish validation failed',
        'PUBLISH_VALIDATION_FAILED',
        violations,
      );
    }

    // Publish is the point `database_schema.md` § 2.12 names for canonicalising
    // accepted answers, so every row is recomputed here from its authored text
    // under the policy this version is being frozen with.
    //
    // Recomputing instead of trusting the stored value is deliberate: a draft
    // may have been written under an earlier policy, and a published version is
    // immutable (BR-4.10), so publishing must not freeze a comparison form the
    // teacher's current config no longer produces. Steps that change the shape
    // of the text run once, here, and grading reads the result.
    await prisma.$transaction(async (tx) => {
      await tx.assessment.update({
        where: { id: assessmentId },
        data: { status: TERMINAL_STATUS.PUBLISHED },
      });

      await tx.assessmentVersion.update({
        where: { id: version.id },
        data: {
          publishedAt: new Date(),
          publishedByUserId: actingTeacherId,
        },
      });

      for (const question of questions) {
        const kind = answerKind(question.type);

        for (const answer of question.accepted) {
          await tx.acceptedAnswer.update({
            where: { id: answer.id },
            data: {
              normalizedValue: normalizeAcceptedAnswer({
                kind,
                value: answer.value,
                gradingConfig: question.gradingConfig,
              }),
            },
          });
        }
      }
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_PUBLISHED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { assessmentId, versionId: version.id },
    });

    return loadOwned(actingTeacherId, assessmentId);
  }

  /**
   * `POST /api/assessments/:assessmentId/archive` — archive any assessment.
   *
   * Archiving keeps the record and its results readable (BR-1.8 / BR-1.6): an
   * assessment that a student has sat is never deleted, because attempts,
   * results and grade history all reference it. `deleteAssessment` narrows that
   * rule rather than replacing it — it removes only assessments with none of
   * those records.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async archiveAssessment({ teacherId, assessmentId, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    if (assessment.status === TERMINAL_STATUS.ARCHIVED) {
      throw new ConflictError(
        'This assessment is already archived',
        'ASSESSMENT_ALREADY_ARCHIVED',
      );
    }

    await prisma.assessment.update({
      where: { id: assessmentId },
      data: { status: TERMINAL_STATUS.ARCHIVED, archivedAt: new Date() },
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_ARCHIVED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { assessmentId },
    });

    return loadOwned(actingTeacherId, assessmentId);
  }

  /**
   * `POST /api/assessments/:assessmentId/restore` — leave the archive.
   *
   * Returns to `PUBLISHED` when the version was already published, and to
   * `DRAFT` otherwise. Restoring a published assessment to `DRAFT` would make
   * an already-delivered version editable, which is exactly what publication
   * exists to prevent.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  static async restoreAssessment({ teacherId, assessmentId, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    if (assessment.status !== TERMINAL_STATUS.ARCHIVED) {
      throw new ConflictError(
        'This assessment is not archived',
        'ASSESSMENT_NOT_ARCHIVED',
      );
    }

    const version = currentVersion(assessment);
    const nextStatus = version?.publishedAt
      ? TERMINAL_STATUS.PUBLISHED
      : TERMINAL_STATUS.DRAFT;

    await prisma.assessment.update({
      where: { id: assessmentId },
      data: { status: nextStatus, archivedAt: null },
    });

    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_RESTORED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { assessmentId, status: nextStatus },
    });

    return loadOwned(actingTeacherId, assessmentId);
  }

  /**
   * `DELETE /api/assessments/:assessmentId` — remove an assessment no student
   * has ever touched.
   *
   * ## Why this exists beside `archiveAssessment`
   *
   * Archiving is the normal end for an assessment: it keeps the record and its
   * results readable, and a teacher creates drafts by mistake — a duplicate, a
   * title typed against the wrong class — that archive cannot remove either.
   * This removes exactly those and refuses everything else.
   *
   * ## The rule is the database's own, and this method only reports it
   *
   * `Attempt`, `AttemptResult` and `GradeHistory` are `Restrict` into the
   * version, so an assessment a student has sat cannot be removed by any code
   * path. The counts below do not enforce that; they exist so the refusal is a
   * structured `409` naming the reason, instead of a foreign-key violation
   * surfacing as a `500`.
   *
   * ## Every version, not the current one
   *
   * `loadOwned` reads `ASSESSMENT_SELECT`, which takes **one** version — the
   * latest. A published-then-republished assessment has more, and the
   * assessment row cannot go while any of them still points at it
   * (`AssessmentVersion.assessmentId` is `Restrict`). The full list is therefore
   * read here, and deleting only the latest would have left the transaction
   * failing on a row nobody was looking at.
   *
   * ## What is deliberately not deleted
   *
   * Nothing on disk. `PacketTracerArtifact.storageKey` is content-addressed by
   * SHA-256, so one `.pka` can be referenced by several versions and by the
   * template it was built from; removing a file because one assessment stopped
   * referencing it would break the others. The rows go, the store is untouched.
   *
   * Children whose foreign key is `Restrict` are removed before the version —
   * `PacketTracerViewer` and `PacketTracerArtifact` — and everything else
   * cascades from it: questions, their options, accepted answers, class
   * assignments and test runs.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<{id: string, title: string, versionsRemoved: number}>}
   * @throws {NotFoundError} when the assessment is missing or another teacher's
   * @throws {ConflictError} when a student has attempted it
   */
  static async deleteAssessment({ teacherId, assessmentId, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);

    // Answers `404` for another teacher's row, exactly as every other write does.
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    const versions = await prisma.assessmentVersion.findMany({
      where: { assessmentId },
      select: { id: true },
    });
    const versionIds = versions.map((version) => version.id);

    const [attempts, results, gradeHistory] = await Promise.all([
      prisma.attempt.count({
        where: { assessmentVersionId: { in: versionIds } },
      }),
      prisma.attemptResult.count({
        where: { assessmentVersionId: { in: versionIds } },
      }),
      prisma.gradeHistory.count({
        where: { assessmentVersionId: { in: versionIds } },
      }),
    ]);

    if (attempts + results + gradeHistory > 0) {
      throw new ConflictError(
        'This assessment has student attempts or results, so it cannot be deleted. Archive it instead.',
        'ASSESSMENT_HAS_HISTORY',
      );
    }

    const title = currentVersion(assessment)?.title ?? '';

    // One transaction: a version removed without its assessment, or the reverse,
    // is a row nobody can reach and nobody can fix.
    await prisma.$transaction(async (tx) => {
      if (versionIds.length > 0) {
        await tx.packetTracerViewer.deleteMany({
          where: { versionId: { in: versionIds } },
        });
        await tx.packetTracerArtifact.deleteMany({
          where: { versionId: { in: versionIds } },
        });
        await tx.assessmentVersion.deleteMany({
          where: { id: { in: versionIds } },
        });
      }

      await tx.assessment.delete({ where: { id: assessmentId } });
    });

    // After the commit, never inside it: an entry recording a deletion that then
    // rolled back would be the audit trail lying about the one thing it exists for.
    // The title is recorded because the row that held it is gone.
    await AuditService.log({
      userId: actingTeacherId,
      action: AuditAction.ASSESSMENT_DELETED,
      ipAddress: actor?.ipAddress,
      userAgent: actor?.userAgent,
      details: { assessmentId, title, versionsRemoved: versionIds.length },
    });

    return { id: assessmentId, title, versionsRemoved: versionIds.length };
  }

  /**
   * `POST /api/assessments/:assessmentId/close` — stop a published assessment
   * early.
   *
   * Closure is written to `Assessment.closedAt` (BR-4.15, owner decision
   * `P0-4`). The published version is **not** touched: `AssessmentVersion.closeAt`
   * keeps its own meaning — the version's availability window end — so BR-4.10
   * immutability holds with no exception. Availability compares the two and the
   * earlier non-null value wins (§ 4.4 condition 7, enforced in
   * `attempt-availability.js`).
   *
   * Only a `PUBLISHED` assessment can be closed. A draft has nothing to stop,
   * and an archived one is already covered by BR-4.14, which blocks new starts
   * on its own.
   *
   * The write is a compare-and-set inside one transaction whose predicate
   * repeats the ownership scope and adds `closedAt: null`. A second close — or a
   * concurrent one — therefore matches no row and is reported as a conflict
   * instead of overwriting the original closure time. **Repeated closes are
   * safe, and `closedAt` is never moved forward**: a closed assessment does not
   * reopen (BR-4.15), and no code path clears the column.
   *
   * @param {object} params
   * @param {string} params.teacherId
   * @param {string} params.assessmentId
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   * @throws {NotFoundError} when it does not exist or belongs to another teacher
   * @throws {ConflictError} `ASSESSMENT_NOT_PUBLISHED` when it is a draft or
   *   archived, `ASSESSMENT_ALREADY_CLOSED` when a close already committed
   */
  static async closeAssessment({ teacherId, assessmentId, actor } = {}) {
    const actingTeacherId = assertActingTeacher(teacherId);
    const assessment = await loadOwned(actingTeacherId, assessmentId);

    if (assessment.status !== TERMINAL_STATUS.PUBLISHED) {
      throw new ConflictError(
        'Only a published assessment can be closed',
        'ASSESSMENT_NOT_PUBLISHED',
      );
    }

    const closedAt = new Date();

    await prisma.$transaction(async (tx) => {
      const { count } = await tx.assessment.updateMany({
        where: {
          id: assessmentId,
          teacherId: actingTeacherId,
          status: TERMINAL_STATUS.PUBLISHED,
          closedAt: null,
        },
        // `updatedAt` is set by hand because `@updatedAt` fires on `update` and
        // `upsert` only, never on a bulk write.
        data: { closedAt, updatedAt: closedAt },
      });

      if (count !== 1) {
        // The observed state is gone: another request closed it first, or it
        // stopped being published. Nothing was written and no audit row is
        // produced; this throw rolls the transaction back.
        throw new ConflictError(
          'This assessment is already closed',
          'ASSESSMENT_ALREADY_CLOSED',
        );
      }

      // Inside the transaction, and strict: a closure that cannot be audited
      // must not commit. `closedAt` ends availability for every student on every
      // version and nothing clears it, so a silent closure is worse than a
      // refused one. Same shape as the enrollment transition
      // (`enrollment.service.js` L461) — the second caller to opt in.
      //
      // `details` is the identifier only, matching `ASSESSMENT_ARCHIVED`.
      await AuditService.log(
        {
          userId: actingTeacherId,
          action: AuditAction.ASSESSMENT_CLOSED,
          ipAddress: actor?.ipAddress,
          userAgent: actor?.userAgent,
          details: { assessmentId },
        },
        tx,
        { strict: true },
      );
    });

    return loadOwned(actingTeacherId, assessmentId);
  }
}
