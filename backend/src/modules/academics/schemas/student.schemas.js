import { z } from 'zod';
import { createValidationError } from '../../../core/middlewares/validate.middleware.js';
import { classIdParams } from './class.schemas.js';

/**
 * Student validation schemas — `business_rules.md` BR-2.12/BR-2.14 and
 * `api_contracts.md` § 3 (Students).
 *
 * ## Why this object is strict
 * `createClassSchema` uses a plain `z.object`, so an unknown key such as
 * `teacherId` is silently *stripped*. That is the wrong behaviour for this
 * endpoint: BR-2.12 **[C]** says `POST /api/students` **rejects** a
 * client-supplied `studentNumber` rather than ignoring it, and
 * `api_contracts.md`:162 repeats it — "a request that supplies one is rejected
 * as an invalid field". `z.strictObject` turns `studentNumber`, and any other
 * undeclared field, into the same uniform `400`.
 *
 * Nothing here decides ownership: `classGroupId` only has to be a plausible
 * identifier, and `StudentService` proves the class belongs to the acting
 * teacher before any write.
 */

export const STUDENT_FIRST_NAME_MAX = 100;
export const STUDENT_LAST_NAME_MAX = 100;
export const STUDENT_EMAIL_MAX = 254;
export const STUDENT_NUMBER_PREFIX = 'STU-';
export const STUDENT_NUMBER_RANDOM_LENGTH = 8;
export const CLASS_GROUP_ID_MAX = 64;

/**
 * Bound for `StudentProfile.notes`, mirroring `CLASS_DESCRIPTION_MAX`. The
 * column is an unbounded `String?` and no business rule states a limit, so this
 * is not a new rule: it is the same free-text bound the sibling description
 * field already enforces, chosen so a pathological body cannot reach the
 * database.
 */
export const STUDENT_NOTES_MAX = 2000;

/** `StudentProfile.id` is a uuid; the bound only keeps an oversized segment out. */
export const STUDENT_PROFILE_ID_MAX = 64;

/**
 * RFC 2606 reserves `.invalid` for addresses that must never resolve, so a
 * synthetic address on this domain can never receive mail.
 *
 * `users.email` is NOT NULL and unique, yet the owner contract allows a student
 * to be created without an email and to supply one during mandatory setup. A
 * generated account therefore carries a placeholder on this domain, which is
 * both undeliverable and trivially recognisable — see `isPlaceholderEmail`.
 */
export const PLACEHOLDER_EMAIL_DOMAIN = 'student.invalid';

/** Deliberately permissive: the backend is not an email-format authority. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const firstNameSchema = z
  .string()
  .trim()
  .min(1, 'First name is required')
  .max(
    STUDENT_FIRST_NAME_MAX,
    `First name must be at most ${STUDENT_FIRST_NAME_MAX} characters`,
  );

const lastNameSchema = z
  .string()
  .trim()
  .min(1, 'Last name is required')
  .max(
    STUDENT_LAST_NAME_MAX,
    `Last name must be at most ${STUDENT_LAST_NAME_MAX} characters`,
  );

/**
 * Optional. An empty string and a missing key both mean "the teacher has no
 * address for this student", which the contract treats as a first-class case
 * rather than an error: the temporary credentials come back in the creation
 * response instead of being emailed, and mandatory setup then requires an
 * address.
 */
const studentEmailSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .toLowerCase()
      .max(
        STUDENT_EMAIL_MAX,
        `Email must be at most ${STUDENT_EMAIL_MAX} characters`,
      )
      .regex(EMAIL_PATTERN, 'Enter a valid email address'),
  ])
  .nullish()
  .transform((value) => (value ? value : null));

/** The class the new student is enrolled into, per BR-2.14. */
const classGroupIdSchema = z
  .string()
  .trim()
  .min(1, 'A class identifier is required')
  .max(CLASS_GROUP_ID_MAX);

export const createStudentSchema = z.object({
  body: z.strictObject({
    firstName: firstNameSchema,
    lastName: lastNameSchema,
    email: studentEmailSchema.optional(),
    classGroupId: classGroupIdSchema,
  }),
});

/* -------------------------------------------------------------------------
 * Student detail and profile update — `GET`/`PATCH /api/students/:studentProfileId`
 * ---------------------------------------------------------------------- */

/**
 * The `:studentProfileId` path parameter.
 *
 * Deliberately *not* a `z.string().uuid()`, exactly like `classIdParams`: a
 * malformed identifier that passes this bound has to reach the ownership guard
 * so that "not a plausible id" and "not your student" are the same non-
 * disclosing `404`. A uuid check would answer `400` for the first case and
 * `404` for the second, which tells a prober whether a shape was ever valid.
 */
export const studentProfileIdParams = z.object({
  studentProfileId: z
    .string()
    .min(1, 'A student identifier is required')
    .max(STUDENT_PROFILE_ID_MAX),
});

/** `GET` takes the identifier and nothing else. */
export const studentDetailParamsSchema = z.object({
  params: studentProfileIdParams,
});

/**
 * Optional free text; an empty string and `null` both mean "clear the notes".
 * Mirrors `classDescriptionSchema` so a cleared form input and an omitted JSON
 * key behave the same way on both resources.
 */
const studentNotesSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .max(
        STUDENT_NOTES_MAX,
        `Notes must be at most ${STUDENT_NOTES_MAX} characters`,
      ),
  ])
  .nullish()
  .transform((value) => (value ? value : null));

/**
 * Academic-profile correction — `api_contracts.md`:504.
 *
 * The contract names exactly three editable fields, and this schema is a
 * `z.strictObject` for the same reason `createStudentSchema` is: BR-2.12 **[C]**
 * requires a client-supplied `studentNumber` to be **rejected**, not dropped,
 * and that rule must hold on the update path too. Strictness also closes the
 * rest of the surface in one move — `email`, `userId`, `role`, `status`,
 * `classGroupId` and any future column are `400` rather than silently ignored.
 *
 * At least one editable field is required, matching `updateClassSchema`: an
 * empty body is a client bug, not a no-op that deserves a `200`.
 */
export const updateStudentSchema = z.object({
  params: studentProfileIdParams,
  body: z
    .strictObject({
      firstName: firstNameSchema.optional(),
      lastName: lastNameSchema.optional(),
      notes: studentNotesSchema.optional(),
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
});

/* -------------------------------------------------------------------------
 * Class roster — `GET /api/classes/:classId/students`
 * ---------------------------------------------------------------------- */

export const ROSTER_SEARCH_MAX = 120;
export const ROSTER_PAGE_LIMIT_MAX = 100;
export const ROSTER_PAGE_LIMIT_DEFAULT = 50;

/**
 * `api_contracts.md`:137 lists exactly four filters, and only these are
 * declared. `status` is an enrollment lifecycle filter, not a class one.
 *
 * `ALL` is a real value rather than an implicit fallback, so a teacher can ask
 * for the full membership history of a class — which BR-2.4 **[C]** keeps
 * intact by never deleting an attempt, answer, grade or appeal when a student
 * is withdrawn.
 */
const ROSTER_STATUS_FILTERS = ['ACTIVE', 'WITHDRAWN', 'COMPLETED', 'ALL'];

/**
 * The contract fixes the two sortable fields but not a direction, so the
 * direction is fixed per field instead of adding an undocumented `order`
 * parameter: a roster reads naturally by family name ascending, while
 * "enrolled at" is only useful newest-first.
 */
const ROSTER_SORT_FIELDS = ['lastName', 'enrolledAt'];

/**
 * Query schema for the roster.
 *
 * Plain `z.object`, matching `classListQuerySchema`: an unknown query parameter
 * is ignored rather than fatal, because the contract does not declare a closed
 * query vocabulary and rejecting one would be inventing a rule. The *body*
 * schema above is strict for the opposite reason — BR-2.12 requires a
 * client-supplied `studentNumber` to be rejected, not dropped.
 *
 * `status` defaults to `ACTIVE`: BR-2.6 **[P]** defines "is a member of class
 * X" as an `ACTIVE` enrollment, so the unfiltered roster means current
 * membership. The contract does not state a default; `ALL` is how a caller asks
 * for history.
 */
export const classRosterQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'Page must be at least 1').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1')
    .max(
      ROSTER_PAGE_LIMIT_MAX,
      `Limit must be at most ${ROSTER_PAGE_LIMIT_MAX}`,
    )
    .default(ROSTER_PAGE_LIMIT_DEFAULT),
  status: z.enum(ROSTER_STATUS_FILTERS).default('ACTIVE'),
  search: z
    .string()
    .trim()
    .max(
      ROSTER_SEARCH_MAX,
      `Search must be at most ${ROSTER_SEARCH_MAX} characters`,
    )
    .optional(),
  sort: z.enum(ROSTER_SORT_FIELDS).default('lastName'),
});

export const listClassRosterSchema = z.object({
  // Reused from the classes schema so the `:classId` rule has one definition.
  params: classIdParams,
  query: classRosterQuerySchema,
});

/**
 * The query half of the route schema. `parseRosterQuery` parses through this
 * envelope rather than through `classRosterQuerySchema` directly, because the
 * envelope is what makes Zod prefix each issue path with `query.`. Parsing the
 * bare schema would yield `field: "limit"` where `validate()` yields
 * `field: "query.limit"` — the same request described two different ways.
 */
const rosterQueryEnvelopeSchema = listClassRosterSchema.pick({ query: true });

/**
 * Parses the raw Express query into typed roster options.
 *
 * `validate()` cannot write `req.query` back to the request (Express 5 query
 * accessors are getter-based), so the controller re-parses here. A failure
 * builds its error through `createValidationError`, the same factory the shared
 * middleware uses, and parses through the same envelope — so the roster
 * endpoint answers one identical `VALIDATION_FAILED` body whichever layer
 * rejects the request.
 *
 * @param {Record<string, unknown>} [rawQuery]
 * @returns {z.infer<typeof classRosterQuerySchema>}
 */
export function parseRosterQuery(rawQuery = {}) {
  const result = rosterQueryEnvelopeSchema.safeParse({ query: rawQuery ?? {} });
  if (!result.success) {
    throw createValidationError(result.error.issues);
  }
  return result.data.query;
}

/**
 * `GET /api/students` — the teacher's whole student body, across every class
 * they own.
 *
 * The three parameters are the roster's own: same `page`/`limit` bounds, the
 * same `search` ceiling, and the same `status` filter with the same `ACTIVE`
 * default, because "is a member of one of my classes" is the same question the
 * roster answers for a single class (BR-2.6 **[P]**).
 *
 * `sort` is deliberately absent. A global list has no single `enrolledAt`, and
 * the two fields the roster contract fixes (`lastName`, `enrolledAt`) would not
 * both apply here — so ordering is fixed and deterministic in the service
 * instead of being a query parameter with an invented enum.
 */
export const studentListQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'Page must be at least 1').default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1')
    .max(
      ROSTER_PAGE_LIMIT_MAX,
      `Limit must be at most ${ROSTER_PAGE_LIMIT_MAX}`,
    )
    .default(ROSTER_PAGE_LIMIT_DEFAULT),
  status: z.enum(ROSTER_STATUS_FILTERS).default('ACTIVE'),
  search: z
    .string()
    .trim()
    .max(
      ROSTER_SEARCH_MAX,
      `Search must be at most ${ROSTER_SEARCH_MAX} characters`,
    )
    .optional(),
});

/** The route envelope `validate()` expects; there are no path parameters. */
export const listStudentsSchema = z.object({ query: studentListQuerySchema });

/** The query-only slice, so Zod prefixes issue paths with `query.`. */
const studentListQueryEnvelopeSchema = listStudentsSchema.pick({ query: true });

/**
 * Parses the raw Express query into typed list options.
 *
 * The same reasoning as `parseRosterQuery`: `validate()` cannot write
 * `req.query` back, so the controller re-parses through the same envelope and
 * fails through the same `createValidationError`, keeping one
 * `VALIDATION_FAILED` body whichever layer rejects the request.
 *
 * @param {Record<string, unknown>} [rawQuery]
 * @returns {z.infer<typeof studentListQuerySchema>}
 */
export function parseStudentListQuery(rawQuery = {}) {
  const result = studentListQueryEnvelopeSchema.safeParse({
    query: rawQuery ?? {},
  });
  if (!result.success) {
    throw createValidationError(result.error.issues);
  }
  return result.data.query;
}
