import { z } from 'zod';
import { BadRequestError } from '../../../core/errors/errors.js';

/**
 * Class validation schemas — `business_rules.md` BR-1.2/BR-1.3/BR-1.9/BR-1.10
 * and `api_contracts.md` § 2 (Classes).
 *
 * Only the fields the class contracts actually accept are declared. Zod strips
 * unknown keys, so a client that tries to send `teacherId`, `status` or
 * `nameNormalized` has the field dropped rather than honoured: ownership is
 * never client-supplied, and lifecycle state only changes through the
 * `archive` / `restore` endpoints (BR-1.5, BR-1.7).
 *
 * The last line of defence is `ClassService`, which re-normalizes `name` into
 * `nameNormalized` itself; the schema exists for a fast, uniform `400`.
 */

export const CLASS_NAME_MAX = 120;
export const CLASS_CODE_MAX = 32;
export const CLASS_DESCRIPTION_MAX = 2000;
export const CLASS_SEARCH_MAX = 120;
export const CLASS_PAGE_LIMIT_MAX = 100;
export const CLASS_PAGE_LIMIT_DEFAULT = 20;

/** BR-1.3 — code charset; also what keeps a code safe to render and search. */
const CLASS_CODE_PATTERN = /^[A-Za-z0-9._-]+$/;

const CLASS_STATUS_FILTERS = ['ACTIVE', 'ARCHIVED', 'ALL'];
const CLASS_SORT_FIELDS = ['name', 'createdAt', 'students'];
const CLASS_ORDERS = ['asc', 'desc'];

/** BR-1.2 — required, 1–120 characters measured after trimming. */
const classNameSchema = z
  .string()
  .trim()
  .min(1, 'Class name is required')
  .max(
    CLASS_NAME_MAX,
    `Class name must be at most ${CLASS_NAME_MAX} characters`,
  );

/**
 * BR-1.3 — optional. `''` and `null` both mean "no code", because a cleared
 * HTML input submits an empty string while a JSON client omits the key.
 */
const classCodeSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .min(1, 'Class code cannot be blank')
      .max(
        CLASS_CODE_MAX,
        `Class code must be at most ${CLASS_CODE_MAX} characters`,
      )
      .regex(
        CLASS_CODE_PATTERN,
        'Class code may only contain letters, digits, dot, underscore and hyphen',
      ),
  ])
  .nullish()
  .transform((value) => (value ? value : null));

/** Optional free text; empty means "clear the description". */
const classDescriptionSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .max(
        CLASS_DESCRIPTION_MAX,
        `Description must be at most ${CLASS_DESCRIPTION_MAX} characters`,
      ),
  ])
  .nullish()
  .transform((value) => (value ? value : null));

/**
 * Optional reference to `AcademicYear`. Existence *and* ownership are checked
 * in the service (it needs the database for that); here the value only has to
 * be a plausible identifier, which keeps a malformed body out of the query.
 */
const academicYearRefSchema = z
  .union([z.literal(''), z.string().trim().min(1).max(64)])
  .nullish()
  .transform((value) => (value ? value : null));

/**
 * `ClassGroup.id` is a uuid, but the guard — not the schema — turns "no such
 * class" into `404`. Bounding length only keeps an oversized path segment out
 * of the query without inventing a second way to say "not found".
 */
export const classIdParams = z.object({
  classId: z.string().min(1, 'A class identifier is required').max(64),
});

/**
 * Query values arrive as strings, so numbers are coerced. This schema is used
 * twice on purpose: mounted through `validate()` for a uniform `400`, and again
 * by `parseListQuery()` because `validate()` cannot write `req.query` back
 * (Express 5 query accessors are getter-based — see `validate.middleware.js`).
 */
export const classListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(CLASS_PAGE_LIMIT_MAX, `Limit must be at most ${CLASS_PAGE_LIMIT_MAX}`)
    .default(CLASS_PAGE_LIMIT_DEFAULT),
  status: z.enum(CLASS_STATUS_FILTERS).default('ACTIVE'),
  search: z.string().trim().max(CLASS_SEARCH_MAX).optional(),
  sort: z.enum(CLASS_SORT_FIELDS).default('createdAt'),
  order: z.enum(CLASS_ORDERS).default('desc'),
});

export const listClassesSchema = z.object({ query: classListQuerySchema });

export const createClassSchema = z.object({
  body: z.object({
    name: classNameSchema,
    code: classCodeSchema.optional(),
    description: classDescriptionSchema.optional(),
    academicYearId: academicYearRefSchema.optional(),
  }),
});

/**
 * BR-1.9/BR-1.10 — rename, recode and re-describe while active. At least one
 * editable field must be present; an empty body is a client bug, not a no-op.
 */
export const updateClassSchema = z.object({
  params: classIdParams,
  body: z
    .object({
      name: classNameSchema.optional(),
      code: classCodeSchema.optional(),
      description: classDescriptionSchema.optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
});

/** `archive` / `restore` take no body — only the class identifier. */
export const classParamsSchema = z.object({ params: classIdParams });

/**
 * Parses the raw Express query into the typed list options.
 *
 * Mirrors `validate()`'s error contract (`BadRequestError` carrying the joined
 * issue messages) so the list endpoint answers a bad query the same way every
 * other endpoint answers a bad body.
 *
 * @param {Record<string, unknown>} [rawQuery]
 * @returns {z.infer<typeof classListQuerySchema>}
 */
export function parseListQuery(rawQuery = {}) {
  const result = classListQuerySchema.safeParse(rawQuery ?? {});
  if (!result.success) {
    throw new BadRequestError(
      result.error.issues.map((issue) => issue.message).join(', '),
    );
  }
  return result.data;
}
