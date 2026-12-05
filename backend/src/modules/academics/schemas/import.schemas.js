import { z } from 'zod';

/**
 * `/api/imports` — `api_contracts.md` § 4.
 *
 * A multipart body arrives field-by-field, so `classGroupId` only exists once
 * multer has parsed the request. `validate()` is therefore mounted **after**
 * `uploadImportFile`, and it rewrites `req.body` alone — `req.file` is untouched,
 * which is what lets the content check and this schema both run.
 *
 * The enumerations mirror `schema.prisma`: `ImportRowResolution` and
 * `ImportDuplicateKind`. `PENDING` is a **stored default**, never a value a client
 * may set — the contract refuses it on every row, so it is absent from
 * `SETTABLE_RESOLUTIONS` and present only as a row *filter*.
 */

const SETTABLE_RESOLUTIONS = [
  'CREATE',
  'ENROLL_EXISTING',
  'UPDATE_EXISTING',
  'SKIP',
];

/** `PENDING` is readable (it is the default state) but not writable. */
const FILTER_RESOLUTIONS = [...SETTABLE_RESOLUTIONS, 'PENDING'];

const DUPLICATE_KINDS = [
  'NONE',
  'IN_FILE',
  'EXISTING_STUDENT',
  'ALREADY_ENROLLED',
];

/** `api_contracts.md` § 4 — `limit` ≤ 200 on the rows endpoint. */
const ROWS_MAX_LIMIT = 200;

/** Matches `BULK_RESOLUTION_MAX_IDS` in `import.service.js`. */
const BULK_MAX_IDS = 500;

const batchIdParams = z.object({
  batchId: z.string().min(1, 'A batch id is required'),
});

/** `POST /api/imports` — the upload. */
export const createImportBatchSchema = z.object({
  body: z.object({
    classGroupId: z.string().min(1, 'A target class is required'),
  }),
});

/** `GET /api/imports/:batchId` and `POST /api/imports/:batchId/cancel`. */
export const batchParamsSchema = z.object({
  params: batchIdParams,
});

/** `GET /api/imports/:batchId/rows` — the filters are query strings, hence `coerce`. */
export const listImportRowsSchema = z.object({
  params: batchIdParams,
  query: z.object({
    resolution: z.enum(FILTER_RESOLUTIONS).optional(),
    duplicateKind: z.enum(DUPLICATE_KINDS).optional(),
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(ROWS_MAX_LIMIT).optional(),
  }),
});

/**
 * `PATCH /api/imports/:batchId/rows/:rowId` — any subset of the editable fields.
 *
 * `email` and `studentNumber` are nullable because an unmapped PDF row carries
 * neither, and that row is corrected through this same endpoint.
 */
export const updateImportRowSchema = z.object({
  params: batchIdParams.extend({
    rowId: z.string().min(1, 'A row id is required'),
  }),
  body: z.object({
    firstName: z.string().min(1).nullable().optional(),
    lastName: z.string().min(1).nullable().optional(),
    email: z.string().email('Invalid email address').nullable().optional(),
    studentNumber: z.string().min(1).nullable().optional(),
    resolution: z.enum(SETTABLE_RESOLUTIONS).optional(),
  }),
});

/** `POST /api/imports/:batchId/rows/bulk-resolution` — at most 500 ids. */
export const bulkResolutionSchema = z.object({
  params: batchIdParams,
  body: z.object({
    rowIds: z
      .array(z.string().min(1))
      .min(1, 'At least one row id is required')
      .max(
        BULK_MAX_IDS,
        `At most ${BULK_MAX_IDS} rows can be resolved at once`,
      ),
    resolution: z.enum(SETTABLE_RESOLUTIONS),
  }),
});

/**
 * `POST /api/imports/:batchId/confirm`.
 *
 * `acknowledgeSkipped` is optional here and enforced where it belongs: the
 * service knows `invalidRows`, and the contract only requires the acknowledgement
 * when that count is above zero (FR-D-11's "no silent import"). A body-less POST
 * is accepted, so the schema itself is optional.
 */
export const confirmImportBatchSchema = z.object({
  params: batchIdParams,
  body: z
    .object({
      acknowledgeSkipped: z.boolean().optional(),
    })
    .optional(),
});

/**
 * Types the rows query for the service.
 *
 * Express 5 query values are getter-based and cannot be written back, so
 * `validate()` types them for the gate but leaves `req.query` untouched. The
 * controller re-derives the same options from the same schema — one definition,
 * so the two cannot diverge — which is how `class.controller.js` handles its
 * list query too.
 *
 * @param {object} query
 * @returns {{resolution?: string, duplicateKind?: string, page?: number, limit?: number}}
 */
export function parseImportListQuery(query) {
  return listImportRowsSchema.shape.query.parse(query ?? {});
}
