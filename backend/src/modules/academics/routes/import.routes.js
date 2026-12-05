import { Router } from 'express';
import {
  authenticate,
  authorize,
} from '../../../core/middlewares/auth.middleware.js';
import { importLimiter } from '../../../core/middlewares/distributed-limiter.middleware.js';
import { validate } from '../../../core/middlewares/validate.middleware.js';
import { ImportController } from '../controllers/import.controller.js';
import { uploadImportFile } from '../middlewares/import-upload.middleware.js';
import {
  batchParamsSchema,
  bulkResolutionSchema,
  confirmImportBatchSchema,
  createImportBatchSchema,
  listImportRowsSchema,
  updateImportRowSchema,
} from '../schemas/import.schemas.js';

/**
 * `/api/imports` — `api_contracts.md` § 4.
 *
 * The chain, in this order:
 *
 * 1. `authenticate` — PASETO access token, session binding (C-10), and the live
 *    role/permission context loaded from the database on each request (A-1-g).
 * 2. `authorize('TEACHER')` — academic routers accept only `TEACHER`, with no
 *    SUPERADMIN bypass: a SUPERADMIN who is not a teacher gets `403` here
 *    (`api_contracts.md` § 1.1).
 * 3. `importLimiter` — ten per fifteen minutes per client, **on the upload only**.
 *    That is where the contract publishes it (§ 4, above `POST /api/imports`); the
 *    read, correction, confirm and cancel routes carry no budget of their own and
 *    are bounded by `globalApiLimiter`.
 * 4. `uploadImportFile` — the multipart parse (3.6), then the magic-byte check.
 *    The limiter sits **before** it so an over-budget caller cannot spend parse
 *    and buffering work.
 * 5. `validate` — after everything that reads the request. A caller who is out of
 *    budget, unauthenticated or not a teacher never learns whether the body was
 *    well-formed.
 *
 * ## No `requirePermission` here
 * The other academic routers gate on `classes:read` and friends. Imports have no
 * permission of their own: `imports:read` and `imports:write` are **explicitly
 * rejected** by the approved permission policy (`a1c-academic-permissions.test.js`
 * asserts the catalogue does not contain them), so `authorize('TEACHER')` is the
 * whole gate — exactly what the contract specifies.
 *
 * ## Ownership is not checked here
 * `importService` proves it: `loadOwnedClass` and `loadOwnedBatch` answer the same
 * non-disclosing `404` for a foreign row as for a missing one, so a class or batch
 * id cannot be probed. Re-deriving it in this layer would create a second answer
 * that could drift from that one.
 *
 * ## Not offered yet
 * The credential handoff of § 4 is **deliberately unspecified** in the contract
 * ("do not invent"): where the one-time credentials are read from, its path, body,
 * error codes and rate limit are undecided. No route is invented for it.
 */

const router = Router();

/**
 * Every route on this router is teacher-only, so the two chains are shared rather
 * than repeated: a route that forgot `authorize` would be a real hole.
 */
const teacherChain = [authenticate, authorize('TEACHER')];

/** The upload additionally carries the contract's import budget. */
const uploadChain = [...teacherChain, importLimiter];

/**
 * The confirm carries the same budget.
 *
 * Decision 5 of `docs/architecture/credential_handoff_contract.md`, approved
 * 2026-11-26 (option A): confirmation provisions up to `IMPORT_CHUNK_SIZE` rows
 * per transaction and returns one-time credentials, so it is bounded like the
 * upload rather than left on the 2000/15 min floor `globalApiLimiter` provides.
 * Built from `teacherChain`, so it cannot outrun the role gate either.
 */
const confirmChain = [...teacherChain, importLimiter];

router.post(
  '/',
  uploadChain,
  uploadImportFile,
  validate(createImportBatchSchema),
  ImportController.createBatch,
);

router.get(
  '/:batchId',
  teacherChain,
  validate(batchParamsSchema),
  ImportController.getBatch,
);

router.get(
  '/:batchId/rows',
  teacherChain,
  validate(listImportRowsSchema),
  ImportController.listRows,
);

router.post(
  '/:batchId/rows/bulk-resolution',
  teacherChain,
  validate(bulkResolutionSchema),
  ImportController.bulkSetResolution,
);

router.patch(
  '/:batchId/rows/:rowId',
  teacherChain,
  validate(updateImportRowSchema),
  ImportController.updateRow,
);

router.post(
  '/:batchId/confirm',
  confirmChain,
  validate(confirmImportBatchSchema),
  ImportController.confirmBatch,
);

router.post(
  '/:batchId/cancel',
  teacherChain,
  validate(batchParamsSchema),
  ImportController.cancelBatch,
);

export default router;
