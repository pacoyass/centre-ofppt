import { parseImportListQuery } from '../schemas/import.schemas.js';
import { importService } from '../services/import.service.js';

/**
 * Import HTTP layer — `api_contracts.md` § 4.
 *
 * Responsibilities stop at: read the acting teacher from `req.user`, hand the
 * validated input to `importService`, respond. Every batch operation already
 * exists on the service — including its ownership proof, which answers a
 * non-disclosing `404` — so nothing here re-derives an owner or re-checks a
 * batch.
 *
 * The identity is never taken from the body or a path segment, so a caller cannot
 * act on behalf of another teacher. `importService` re-asserts it
 * (`assertActingTeacher`), so this layer does not duplicate that check.
 */

/**
 * The service speaks `CSV` / `PDF`; multer reports MIME types. `text/plain` is on
 * the contract's allowlist as a CSV spelling, and `import-upload.middleware.js`
 * has already rejected anything that is not one of these three.
 */
const FILE_TYPE_BY_MIME = {
  'application/pdf': 'PDF',
  'text/csv': 'CSV',
  'text/plain': 'CSV',
};

export class ImportController {
  /**
   * `POST /api/imports` — parse an uploaded CSV/PDF into a reviewable batch.
   *
   * `201` with the batch, per the contract. Nothing is persisted as a student at
   * this step; the batch is a staging record with a TTL.
   */
  static async createBatch(req, res, next) {
    try {
      const result = await importService.createBatch({
        actingTeacherId: req.user?.userId,
        classGroupId: req.body.classGroupId,
        // The original name is display-only: the service sanitizes it for
        // storage and never uses it as a path.
        fileName: req.file.originalname,
        fileType: FILE_TYPE_BY_MIME[req.file.mimetype],
        bytes: req.file.buffer,
      });

      return res.status(201).json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/imports/:batchId` — batch metadata plus the stored counters. */
  static async getBatch(req, res, next) {
    try {
      const result = await importService.getBatch({
        batchId: req.params.batchId,
        actingTeacherId: req.user?.userId,
      });

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /** `GET /api/imports/:batchId/rows` — filtered, paginated rows. */
  static async listRows(req, res, next) {
    try {
      const result = await importService.listRows({
        batchId: req.params.batchId,
        actingTeacherId: req.user?.userId,
        filters: parseImportListQuery(req.query),
      });

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `PATCH /api/imports/:batchId/rows/:rowId` — correct a row.
   *
   * Only the keys present are changed; the service re-validates the row and
   * recomputes its duplicates and the batch counters, and refuses an illegal
   * resolution with the published `400 VALIDATION_FAILED` mechanism.
   */
  static async updateRow(req, res, next) {
    try {
      const result = await importService.updateRow({
        batchId: req.params.batchId,
        rowId: req.params.rowId,
        actingTeacherId: req.user?.userId,
        changes: req.body ?? {},
      });

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /** `POST /api/imports/:batchId/rows/bulk-resolution` — one resolution, many rows. */
  static async bulkSetResolution(req, res, next) {
    try {
      const result = await importService.bulkSetResolution({
        batchId: req.params.batchId,
        rowIds: req.body.rowIds,
        resolution: req.body.resolution,
        actingTeacherId: req.user?.userId,
      });

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /**
   * `POST /api/imports/:batchId/confirm` — provision the batch.
   *
   * Idempotency is the contract's, not a new invented code: a second confirm
   * answers `409 IMPORT_BATCH_CONFIRMED` **with the same `data`**, so a client that
   * lost the first response can still read the stored counts instead of
   * re-importing. The `actor` carries the audit context the service records.
   */
  static async confirmBatch(req, res, next) {
    try {
      const result = await importService.confirmBatch({
        batchId: req.params.batchId,
        actingTeacherId: req.user?.userId,
        acknowledgeSkipped: req.body?.acknowledgeSkipped === true,
        actor: { ipAddress: req.ip, userAgent: req.get('user-agent') },
      });

      // BR-3.25a: this response carries plaintext temporary passwords exactly
      // once, so no cache — proxy, browser or disk — may retain it. Set before
      // either outcome on purpose: the 409 repeats no credentials, but a header
      // applied conditionally is a header that eventually gets forgotten on one
      // branch.
      res.set('Cache-Control', 'no-store');
      res.set('Pragma', 'no-cache');

      if (result.alreadyConfirmed) {
        return res.status(409).json({
          status: 'error',
          code: 'IMPORT_BATCH_CONFIRMED',
          message: 'This batch has already been confirmed',
          data: result,
        });
      }

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }

  /** `POST /api/imports/:batchId/cancel` — terminal, deletes the staging file. */
  static async cancelBatch(req, res, next) {
    try {
      const result = await importService.cancelBatch({
        batchId: req.params.batchId,
        actingTeacherId: req.user?.userId,
      });

      return res.json({ status: 'success', data: result });
    } catch (error) {
      return next(error);
    }
  }
}
