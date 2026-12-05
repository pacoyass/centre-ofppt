import prisma from '../../../core/config/prisma.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { isPastDeadline } from '../domain/attempt-deadline.js';
import { GradingService } from './grading.service.js';

/**
 * Answer writing — `POST /api/attempts/:attemptId/answers` (autosave).
 *
 * `api_contracts.md` § 6 L916-937 and `business_rules.md` § 5.1 are the
 * specification; this file is where each of their clauses is either honoured or
 * explicitly deferred.
 *
 * ## What a caller can and cannot decide
 *
 * The owner comes from the verified session and is matched against the row
 * (`attempt.studentProfileId !== owner` → the same `404` a missing attempt
 * produces), exactly like `GradingService`. Nothing in the batch can name an
 * attempt, a student or a version: the payload carries question ids and answers
 * only, and every question id is resolved against **this attempt's** version.
 * No score, point value, correctness flag or grading field is read from the
 * request — `answer.schemas.js` rejects them at the edge and this service never
 * looks for them.
 *
 * ## Why the batch is all-or-nothing
 *
 * BR-5.10 requires it: an unknown question id rejects the whole batch with `400`
 * and no partial write. The service therefore validates **every** entry before
 * it writes the first one, and it collects every violation instead of throwing on
 * the first, so a client learns about all of them from one response. Since the
 * writes happen inside one transaction, a later failure still leaves no partial
 * answer set.
 *
 * ## Idempotency
 *
 * `Answer` is `@@unique([attemptId, questionId])` — the schema comment says so
 * outright: *"One answer row per question per attempt: makes autosave an
 * idempotent upsert."* Saving the same batch twice updates one row rather than
 * inserting a second, and `AnswerSelection` is `@@unique([answerId, optionId])`
 * with the previous rows deleted first, so the selections are **replaced**, not
 * appended (BR-5.13).
 *
 * ## The revision, and why there is no compare-and-set on it
 *
 * BR-5.14: the revision advances **once per accepted batch**, and an out-of-order
 * batch is still accepted — *"optimistic rejection is deliberately avoided —
 * losing an answer is worse than an out-of-order save"*. So the increment is
 * guarded on the **status**, never on the revision, and `conflict` is reported
 * from the value the caller sent rather than used to refuse the write. Two
 * concurrent batches can therefore both report the revision they read plus one;
 * the next call sees the divergence and answers `conflict: true`, which is the
 * mechanism the rule relies on.
 *
 * The status guard is what makes a concurrent submission win: if the attempt
 * stopped being `IN_PROGRESS` between the read and the update, the increment
 * affects no row, the transaction is abandoned and no answer survives it
 * (BR-5.19).
 *
 * ## The deadline (BR-5.9)
 *
 * A batch is accepted only while `now <= expiresAt + ATTEMPT_SUBMIT_GRACE_SECONDS`
 * — 30 seconds by default, one configured value read once in
 * `domain/attempt-deadline.js` and shared with submit and finalization. A late
 * batch is **refused and the attempt is finalized**: the saved answers are graded
 * on demand and the attempt becomes `GRADED`, so the student cannot keep editing
 * behind a rejected save. The refusal is reported out of the transaction, because
 * finalization has to commit its own.
 *
 * ## What is deliberately not here
 *
 * - **No sweeper.** BR-5.8's 60-second sweeper is not implemented (owner
 *   decision): finalization happens when something touches the attempt.
 * - **No `{ finalized: true }` error payload.** `api_contracts.md` shows one on
 *   `409 ATTEMPT_EXPIRED`. The shared error envelope carries field-level detail
 *   only as an array (`error.middleware.js` copies `details` into `errors[]` when
 *   it is an array), so an object-shaped `{ finalized: true }` has nowhere to go
 *   without changing the envelope for every route. Deferred rather than faked.
 * - **No audit row.** BR-0.7 is about actions that change academic records;
 *   autosave writes draft answer state up to 120 times a minute, and the
 *   auditable event is the graded submission (`ATTEMPT_GRADED`). Flooding the
 *   ledger with keystroke-level rows would bury it. Flagged for the owner.
 * - **No grading, ever.** BR-5.15: this path never computes and never returns
 *   correctness, and it does not touch `AnswerGrade` or `AttemptResult`.
 */

/** The only status an answer may be written in — BR-5.9, BR-5.19. */
const EDITABLE_STATUS = 'IN_PROGRESS';

/**
 * The answer shape each question type accepts.
 *
 * `OPTION` is one selection at most (`SINGLE_CHOICE`, `TRUE_FALSE`), `OPTIONS`
 * any subset (`MULTIPLE_CHOICE`) and `TEXT` a free-text answer exclusive with
 * selections (BR-5.11, BR-5.12). The values come from the `QuestionType` enum;
 * a type outside this map is a schema/engine mismatch, so it fails loudly rather
 * than being answered with a guessed shape.
 */
const SHAPE_BY_TYPE = Object.freeze({
  SINGLE_CHOICE: 'OPTION',
  TRUE_FALSE: 'OPTION',
  MULTIPLE_CHOICE: 'OPTIONS',
  SHORT_TEXT: 'TEXT',
  POWERSHELL: 'TEXT',
  LINUX_SHELL: 'TEXT',
  CISCO_CLI: 'TEXT',
});

/**
 * The attempt as this path needs it: its status and revision, its owner, its
 * deadline, and the questions of the version it was started against — with the
 * option ids each question accepts. An allow-list, so no prompt, no accepted
 * answer and no `gradingConfig` is pulled into memory to write an answer.
 */
const ATTEMPT_SELECT = {
  id: true,
  status: true,
  revision: true,
  studentProfileId: true,
  expiresAt: true,
  assessmentVersion: {
    select: {
      id: true,
      questions: {
        select: {
          id: true,
          type: true,
          options: { select: { id: true } },
        },
      },
    },
  },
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
      `${name} is required to save answers for this attempt`,
      'ATTEMPT_INVALID_INPUT',
    );
  }
  return value;
}

/**
 * Refuses a write to an attempt that is no longer editable.
 *
 * The codes are the ones `api_contracts.md` § 6 already publishes for this
 * endpoint (`ALREADY_SUBMITTED`, `ATTEMPT_EXPIRED`) plus the `VOID` case it does
 * not cover, which reuses the `ATTEMPT_NOT_SUBMITTABLE` code the submit contract
 * introduced rather than minting a new one.
 *
 * @param {string} status
 * @throws {ConflictError}
 */
function assertEditable(status) {
  if (status === EDITABLE_STATUS) return;

  if (status === 'EXPIRED') {
    throw new ConflictError('This attempt has expired', 'ATTEMPT_EXPIRED');
  }

  if (status === 'SUBMITTED' || status === 'GRADED') {
    throw new ConflictError(
      'This attempt has already been submitted',
      'ALREADY_SUBMITTED',
    );
  }

  throw new ConflictError(
    'This attempt can no longer be edited',
    'ATTEMPT_NOT_SUBMITTABLE',
  );
}

/**
 * Every way one entry disagrees with its question, as `{field, message}` pairs.
 *
 * Pure and total: it reads the entry and the question and returns what is wrong
 * rather than throwing, so the caller can report all violations at once and so
 * the rules can be tested without a database or a transaction.
 *
 * @param {Array<object>} answers the validated batch
 * @param {Map<string, object>} questionsById
 * @returns {Array<{field: string, message: string}>}
 */
function collectViolations(answers, questionsById) {
  const violations = [];
  const seen = new Set();

  for (const [index, entry] of answers.entries()) {
    const question = questionsById.get(entry.questionId);
    const shape = SHAPE_BY_TYPE[question.type];

    if (!shape) {
      throw new Error(
        `AnswerService: no answer shape is defined for question type ${question.type}`,
      );
    }

    const field = (name) => `answers.${index}.${name}`;

    if (seen.has(entry.questionId)) {
      violations.push({
        field: field('questionId'),
        message: 'The same question appears twice in one batch',
      });
    }
    seen.add(entry.questionId);

    const optionIds = entry.selectedOptionIds ?? [];

    if (shape === 'TEXT') {
      if (optionIds.length > 0) {
        violations.push({
          field: field('selectedOptionIds'),
          message: 'A text question accepts no selected options',
        });
      }
      continue;
    }

    if (entry.textAnswer !== undefined) {
      violations.push({
        field: field('textAnswer'),
        message: 'A choice question accepts no text answer',
      });
    }

    if (shape === 'OPTION' && optionIds.length > 1) {
      violations.push({
        field: field('selectedOptionIds'),
        message: 'This question accepts at most one option',
      });
    }

    if (new Set(optionIds).size !== optionIds.length) {
      violations.push({
        field: field('selectedOptionIds'),
        message: 'The same option appears twice',
      });
    }

    const accepted = new Set(question.options.map((option) => option.id));

    for (const [position, optionId] of optionIds.entries()) {
      if (!accepted.has(optionId)) {
        violations.push({
          field: `${field('selectedOptionIds')}.${position}`,
          message: 'This option does not belong to the question',
        });
      }
    }
  }

  return violations;
}

/**
 * What one entry does to the stored answer.
 *
 * BR-5.13: an empty text or an empty selection set **clears** the answer, which
 * deletes the row rather than storing an empty one. Everything else is a write,
 * with `textAnswer` and the option list mutually exclusive by shape.
 *
 * @param {object} entry
 * @param {object} question
 * @returns {{clears: boolean, textAnswer: string|null, optionIds: string[]}}
 */
function planWrite(entry, question) {
  if (SHAPE_BY_TYPE[question.type] === 'TEXT') {
    const textAnswer = entry.textAnswer ?? '';

    return textAnswer.length === 0
      ? { clears: true, textAnswer: null, optionIds: [] }
      : { clears: false, textAnswer, optionIds: [] };
  }

  const optionIds = entry.selectedOptionIds ?? [];

  return optionIds.length === 0
    ? { clears: true, textAnswer: null, optionIds: [] }
    : { clears: false, textAnswer: null, optionIds };
}

export class AnswerService {
  /**
   * Saves one autosave batch and returns the attempt's new revision state.
   *
   * @param {object} params
   * @param {string} params.attemptId from the path, checked against the owner
   * @param {string} params.studentProfileId from the verified session, never
   *   from the request
   * @param {number} params.baseRevision the revision the client last saw
   *   (BR-5.14); used to report `conflict`, never to refuse the write
   * @param {Array<object>} params.answers the validated batch
   * @param {Date} [params.now] the server clock, so `savedAt` and the stored
   *   `lastSavedAt` are one instant
   * @returns {Promise<{revision: number, savedAt: Date, expiresAt: Date|null,
   *   conflict: boolean, rejected: Array}>}
   * @throws {UnauthorizedError} when an identifier is unusable
   * @throws {NotFoundError} when the attempt does not exist or is not the
   *   caller's
   * @throws {ConflictError} when the attempt is not editable right now
   * @throws {BadRequestError} when the batch is not valid for this version
   */
  static async saveAnswers({
    attemptId,
    studentProfileId,
    baseRevision,
    answers,
    now = new Date(),
    graceSeconds,
  } = {}) {
    const id = requireId(attemptId, 'attemptId');
    const owner = requireId(studentProfileId, 'studentProfileId');
    const batch = Array.isArray(answers) ? answers : [];

    const outcome = await prisma.$transaction(async (tx) => {
      const attempt = await tx.attempt.findUnique({
        where: { id },
        select: ATTEMPT_SELECT,
      });

      // Another student's attempt and one that does not exist answer the same
      // 404, so attempt ids cannot be probed.
      if (!attempt || attempt.studentProfileId !== owner) {
        throw new NotFoundError('Attempt not found');
      }

      // BR-5.9: a save is accepted only while `now <= expiresAt + grace`, and a
      // late one **finalizes** the attempt before it is refused. The refusal is
      // reported out of the transaction rather than thrown inside it, because
      // finalization commits in its own transaction — throwing here would roll
      // back nothing but would leave the attempt unfinalized behind a 409.
      if (
        attempt.status === EDITABLE_STATUS &&
        isPastDeadline({
          expiresAt: attempt.expiresAt,
          now,
          graceSeconds,
        })
      ) {
        return { outcome: 'expired' };
      }

      assertEditable(attempt.status);

      const questionsById = new Map(
        attempt.assessmentVersion.questions.map((question) => [
          question.id,
          question,
        ]),
      );

      // BR-5.10, checked before anything else so the refusal names the real
      // problem: an id from another version is not a shape violation.
      const unknownQuestionIds = [
        ...new Set(
          batch
            .filter((entry) => !questionsById.has(entry.questionId))
            .map((entry) => entry.questionId),
        ),
      ];

      if (unknownQuestionIds.length > 0) {
        throw new BadRequestError(
          'The batch contains questions that are not part of this attempt',
          'QUESTION_NOT_IN_VERSION',
          unknownQuestionIds.map((questionId) => ({
            field: 'answers.questionId',
            message: `${questionId} is not a question of this attempt`,
          })),
        );
      }

      const violations = collectViolations(batch, questionsById);

      if (violations.length > 0) {
        throw new BadRequestError(
          'Invalid request data',
          'VALIDATION_FAILED',
          violations,
        );
      }

      for (const entry of batch) {
        const question = questionsById.get(entry.questionId);
        const plan = planWrite(entry, question);

        if (plan.clears) {
          // BR-5.13: cleared means unanswered, and the row is what remembers
          // that — `AnswerSelection` rows follow it through the cascade.
          await tx.answer.deleteMany({
            where: { attemptId: id, questionId: entry.questionId },
          });
          continue;
        }

        const stored = await tx.answer.upsert({
          where: {
            attemptId_questionId: {
              attemptId: id,
              questionId: entry.questionId,
            },
          },
          create: {
            attemptId: id,
            questionId: entry.questionId,
            textAnswer: plan.textAnswer,
          },
          update: { textAnswer: plan.textAnswer },
          select: { id: true },
        });

        // Replace, never append: the delete runs first so the unique
        // `(answerId, optionId)` pair cannot be violated by a re-save.
        await tx.answerSelection.deleteMany({ where: { answerId: stored.id } });

        if (plan.optionIds.length > 0) {
          await tx.answerSelection.createMany({
            data: plan.optionIds.map((optionId) => ({
              answerId: stored.id,
              optionId,
            })),
          });
        }
      }

      const updated = await tx.attempt.updateMany({
        where: { id, status: EDITABLE_STATUS },
        data: { revision: { increment: 1 }, lastSavedAt: now },
      });

      if (updated.count !== 1) {
        // The attempt left `IN_PROGRESS` while this batch was being written:
        // abandon it rather than keep an answer the student can no longer edit
        // (BR-5.19). The status guard is what makes this the winning write.
        throw new ConflictError(
          'This attempt has already been submitted',
          'ALREADY_SUBMITTED',
        );
      }

      return {
        revision: attempt.revision + 1,
        savedAt: now,
        expiresAt: attempt.expiresAt,
        // BR-5.14 reads the conflict from what the client last saw. A value
        // *above* the stored revision is divergence too — a client cannot be
        // ahead of the server — so both directions report it.
        conflict: baseRevision !== attempt.revision,
        // The batch is atomic (BR-5.10): nothing is ever partially rejected, so
        // this is always empty today. The key is part of the contract.
        rejected: [],
      };
    });

    if (outcome?.outcome === 'expired') {
      // Its own transaction, so the frozen answers and the result survive the
      // refusal below. Idempotent: a concurrent caller finds it already graded.
      await GradingService.finalizeExpiredAttempt({
        attemptId: id,
        studentProfileId: owner,
        now,
        graceSeconds,
      });

      throw new ConflictError('This attempt has expired', 'ATTEMPT_EXPIRED');
    }

    return outcome;
  }
}
