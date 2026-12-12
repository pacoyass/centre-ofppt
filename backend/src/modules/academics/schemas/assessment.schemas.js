import { z } from 'zod';

import { createValidationError } from '../../../core/middlewares/validate.middleware.js';

/**
 * Assessment validation — `business_rules.md` and `api_contracts.md` § 3
 * (Assessments). The catalogue already grants `assessments:read` and
 * `assessments:write` to TEACHER; this module is the code behind them.
 *
 * ## The shape
 *
 * `Assessment` is the thing a teacher owns and lists: a `type` and a lifecycle
 * `status`. Its content lives on `AssessmentVersion`, which is created with it
 * at version 1 and carries the title and the delivery settings. Splitting them
 * is what lets a published version stay frozen while a new draft is prepared,
 * so this module never edits a version in place once it is published.
 */

export const ASSESSMENT_TYPES = ['EXERCISE', 'EXAM'];

/**
 * Theoretical or practical — a different axis from {@link ASSESSMENT_TYPES}.
 *
 * `ASSESSMENT_TYPES` says how much an assessment counts for and is read by the dashboard
 * and the student lists; this says what kind of work it asks for and decides which wizard
 * steps exist. Kept as a separate list rather than folded into the other enum, which would
 * change the meaning of a column three features already depend on.
 */
export const ASSESSMENT_KINDS = ['THEORETICAL', 'PRACTICAL'];
export const ASSESSMENT_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];
export const ASSESSMENT_STATUS_FILTERS = [...ASSESSMENT_STATUSES, 'ALL'];

export const ASSESSMENT_TITLE_MAX = 200;
export const ASSESSMENT_TEXT_MAX = 5000;
export const ASSESSMENT_DURATION_MAX = 600;
export const ASSESSMENT_MAX_ATTEMPTS_MAX = 10;
export const ASSESSMENT_SEARCH_MAX = 120;
export const ASSESSMENT_PAGE_LIMIT_MAX = 100;
export const ASSESSMENT_PAGE_LIMIT_DEFAULT = 20;
export const ASSESSMENT_CLASS_IDS_MAX = 50;

const title = z
  .string()
  .trim()
  .min(1, 'Title is required')
  .max(
    ASSESSMENT_TITLE_MAX,
    `Title must be at most ${ASSESSMENT_TITLE_MAX} characters`,
  );

const longText = z
  .string()
  .trim()
  .max(
    ASSESSMENT_TEXT_MAX,
    `Text must be at most ${ASSESSMENT_TEXT_MAX} characters`,
  );

/** An ISO instant, normalized to a `Date`. An empty string clears the value. */
const instant = z
  .union([z.literal(''), z.string().datetime({ offset: true }), z.null()])
  .transform((value) => (value ? new Date(value) : null))
  .optional();

/**
 * `POST /api/assessments`.
 *
 * Strict: `teacherId`, `status` and every other server-controlled field are
 * rejected rather than stripped, so a client cannot claim ownership or create
 * an already-published assessment.
 */
export const createAssessmentSchema = z.object({
  body: z.strictObject({
    type: z.enum(ASSESSMENT_TYPES),
    /**
     * Theoretical or practical, chosen before anything else is entered.
     *
     * Required at creation and not derivable afterwards: it decides which steps the
     * wizard shows, and the two kinds hold records the other forbids — questions versus
     * a Packet Tracer configuration. A default would silently put every assessment into
     * one of them.
     */
    kind: z.enum(ASSESSMENT_KINDS),
    title,
    description: longText.optional(),
    instructions: longText.optional(),
    durationMinutes: z.coerce
      .number()
      .int()
      .min(1)
      .max(ASSESSMENT_DURATION_MAX)
      .optional(),
    openAt: instant,
    closeAt: instant,
    maxAttempts: z.coerce
      .number()
      .int()
      .min(1)
      .max(ASSESSMENT_MAX_ATTEMPTS_MAX)
      .optional(),
    // Optional at creation: a draft may be prepared before its classes are
    // chosen. Publishing is what requires one.
    classGroupIds: z
      .array(z.string().min(1).max(64))
      .max(ASSESSMENT_CLASS_IDS_MAX)
      .optional(),
  }),
});

/**
 * `PATCH /api/assessments/:assessmentId` — the draft's editable fields.
 *
 * Only a `DRAFT` assessment may be corrected; once published, the version is
 * immutable. `type` and the class assignment are therefore absent: changing
 * either after publication would silently alter an assessment students may
 * already have taken.
 */
export const updateAssessmentSchema = z.object({
  params: z.object({ assessmentId: z.string().min(1).max(64) }),
  body: z
    .strictObject({
      /**
       * Settable **once**, on an assessment whose kind is still `null`.
       *
       * Every row written before the column existed is `null`, and the teacher has to be
       * able to say which kind those are rather than have one guessed for them. The
       * service refuses a second change, so this is not a way to convert an assessment
       * after the fact — only to answer a question that was never asked.
       */
      kind: z.enum(ASSESSMENT_KINDS).optional(),
      title: title.optional(),
      description: longText.optional(),
      instructions: longText.optional(),
      durationMinutes: z.coerce
        .number()
        .int()
        .min(1)
        .max(ASSESSMENT_DURATION_MAX)
        .optional(),
      openAt: instant,
      closeAt: instant,
      maxAttempts: z.coerce
        .number()
        .int()
        .min(1)
        .max(ASSESSMENT_MAX_ATTEMPTS_MAX)
        .optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field must be supplied',
    }),
});

export const assessmentParamsSchema = z.object({
  params: z.object({ assessmentId: z.string().min(1).max(64) }),
});

export const assessmentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'Page must be at least 1').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1')
    .max(
      ASSESSMENT_PAGE_LIMIT_MAX,
      `Limit must be at most ${ASSESSMENT_PAGE_LIMIT_MAX}`,
    )
    .default(ASSESSMENT_PAGE_LIMIT_DEFAULT),
  status: z.enum(ASSESSMENT_STATUS_FILTERS).default('ALL'),
  type: z.enum(ASSESSMENT_TYPES).optional(),
  search: z
    .string()
    .trim()
    .max(
      ASSESSMENT_SEARCH_MAX,
      `Search must be at most ${ASSESSMENT_SEARCH_MAX} characters`,
    )
    .optional(),
});

export const listAssessmentsSchema = z.object({
  query: assessmentListQuerySchema,
});

/** The query-only slice, so Zod prefixes issue paths with `query.`. */
const listQueryEnvelopeSchema = listAssessmentsSchema.pick({ query: true });

/**
 * Parses the raw Express query into typed list options.
 *
 * The same reasoning as `parseRosterQuery`: `validate()` cannot write
 * `req.query` back, so the controller re-parses through the same envelope and
 * fails through the same factory — one `VALIDATION_FAILED` body either way.
 *
 * @param {Record<string, unknown>} [rawQuery]
 * @returns {z.infer<typeof assessmentListQuerySchema>}
 */
export function parseAssessmentListQuery(rawQuery = {}) {
  const result = listQueryEnvelopeSchema.safeParse({ query: rawQuery ?? {} });
  if (!result.success) {
    throw createValidationError(result.error.issues);
  }
  return result.data.query;
}
