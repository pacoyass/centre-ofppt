import { z } from 'zod';

import { AUTHORING_LIMITS } from '../domain/authoring-limits.js';

/**
 * Answer-write validation — `api_contracts.md` § 6 (`POST
 * /api/attempts/:attemptId/answers`) and `business_rules.md` § 5.1.
 *
 * ## What the schema can decide, and what it cannot
 *
 * The schema checks the **shape** of every entry and nothing else: length
 * bounds, "an id is an id", and the strictness that keeps grading data out. It
 * cannot check whether a question belongs to this attempt's version, whether an
 * option belongs to its question, or whether a text answer was sent for a
 * choice question — all three need the stored version, so they live in
 * `AnswerService` and answer `400 QUESTION_NOT_IN_VERSION` or
 * `400 VALIDATION_FAILED` from there (BR-5.10 to BR-5.12).
 *
 * ## Why every entry is strict
 *
 * `z.strictObject` refuses `points`, `awardedPoints`, `isCorrect`, `score` or
 * any future field with the uniform `400` instead of dropping it silently. A
 * client therefore cannot appear to write a mark, and a field added to this
 * contract later cannot be mistaken for one the server already honours. This is
 * BR-6.6 at the edge, next to the engine that enforces it internally.
 *
 * ## `baseRevision` is required
 *
 * BR-5.14 has the client send the revision it last saw, so the response can say
 * `conflict: true` when the server has moved on. Without the field there is
 * nothing to compare, so it is required rather than defaulted: a silent default
 * would report "no conflict" for a client that never told us its state.
 *
 * ## Cleared answers
 *
 * An empty `textAnswer` or an empty `selectedOptionIds` array is how a client
 * clears an answer (BR-5.13). Both are accepted here; deleting the row is the
 * service's job, not the schema's.
 */

/** Identifiers in the payload: same bound as `ATTEMPT_ID_MAX`, no format check. */
const IDENTIFIER_MAX = 64;

/**
 * One entry of the batch.
 *
 * `selectedOptionIds` and `textAnswer` are both optional and mutually exclusive
 * per question type, which the service enforces. No cap is placed on the number
 * of selected options: each one has to match an option of that question, so the
 * question's own option set is the real bound — a cap here would be a second,
 * invented limit that could refuse a legal `MULTIPLE_CHOICE` answer.
 */
const answerEntrySchema = z.strictObject({
  questionId: z
    .string()
    .min(1, 'A question identifier is required')
    .max(IDENTIFIER_MAX),
  selectedOptionIds: z.array(z.string().min(1).max(IDENTIFIER_MAX)).optional(),
  textAnswer: z.string().max(AUTHORING_LIMITS.ANSWER_MAX_CHARS).optional(),
});

/**
 * `POST /api/attempts/:attemptId/answers`.
 *
 * The outer object is a plain `z.object` for the reason `createAttemptSchema`
 * records: `validate()` always parses `{ body, query, params }` as one object, so
 * a strict outer would report `query` as unrecognized on a route that declares no
 * query schema.
 *
 * An empty `answers` array is legal and is a no-op save: the batch is accepted,
 * nothing is written, and the revision still advances once, because BR-5.14
 * counts batches rather than changed rows.
 */
export const saveAnswersSchema = z.object({
  body: z.strictObject({
    baseRevision: z
      .number()
      .int('baseRevision must be an integer')
      .min(0, 'baseRevision cannot be negative'),
    answers: z.array(answerEntrySchema),
  }),
});
