import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { config } from '../../../core/config/index.js';
import defaultDb from '../../../core/config/prisma.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '../../../core/errors/errors.js';
import { createValidationError } from '../../../core/middlewares/validate.middleware.js';
import {
  AuditAction,
  AuditService,
} from '../../../core/utils/audit.service.js';
import {
  generateTemporaryPassword,
  hashPassword,
} from '../../../core/utils/auth.js';
import { logger } from '../../../core/utils/logger.js';
import { parseCsvCandidate } from './csv-parser.js';
import {
  isResolutionLegalForRow,
  validateImportRows,
} from './import-validator.js';
import { extractPdfRows } from './pdf-extractor.js';
import {
  generateStudentNumber,
  isStudentNumberCollision,
  MAX_STUDENT_NUMBER_ATTEMPTS,
  provisionStudent,
  STUDENT_ROLE_NAME,
} from './student.service.js';

/**
 * Import staging service — `business_rules.md` § 3.4 (BR-3.19 … BR-3.27) and
 * `api_contracts.md` § 4. Roadmap item 3.5.
 *
 * Six deliverables: batch creation, temp-file handling with a TTL and a cleanup
 * job, row corrections, bulk resolution, chunked CAS confirmation, and
 * cancel/expire. Routes, controllers, Multer and the credential-handoff
 * response are item 3.7; the frontend is item 3.6.
 *
 * Nothing here writes a plaintext credential anywhere: a generated temporary
 * password exists only in the confirmation result returned to the caller
 * (§ 25.3). It is never persisted, logged, or part of a batch or row read.
 */

/** BR-3.23 — chunked confirmation transactions of at most 100 rows. */
export const IMPORT_CHUNK_SIZE = 100;

/** `api_contracts.md` § 4 — `bulk-resolution` accepts at most 500 ids. */
export const BULK_RESOLUTION_MAX_IDS = 500;

/**
 * Preview length. The response contract publishes `preview` plus the
 * `previewTruncated` flag but does not fix the length; this is a presentation
 * constant of the service, not a business rule.
 */
export const IMPORT_PREVIEW_ROWS = 50;

/** Staging-file sweep cadence, mirroring `startTokenCleanupTask`'s shape. */
export const IMPORT_CLEANUP_INTERVAL_MS = 30 * 60 * 1000;

/** § 25.2 — the one message used for every refused resolution. */
export const RESOLUTION_REFUSED_MESSAGE =
  'This resolution is not allowed for this row.';

/** BR-3.20 — confirmation is blocked while a valid row is still unresolved. */
export const UNRESOLVED_ROWS_MESSAGE =
  'Every valid row must have a resolution before confirming.';

/** § 4 — `acknowledgeSkipped` is required when the batch has invalid rows. */
export const ACKNOWLEDGE_SKIPPED_MESSAGE =
  'Confirming a batch with skipped rows must be acknowledged.';

/** Staging statuses from which a row may still be corrected or resolved. */
const EDITABLE_STATUS = 'PARSED';

/** Resolutions that provision something at confirmation (BR-3.17/BR-3.22). */
const PROVISIONING_RESOLUTIONS = new Set([
  'CREATE',
  'ENROLL_EXISTING',
  'UPDATE_EXISTING',
]);

const SELECTED_FIELDS = new Set([
  'firstName',
  'lastName',
  'email',
  'studentNumber',
]);

/**
 * @param {unknown} teacherId
 * @returns {string}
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
 * Display-name sanitisation only: the stored `fileName` is never used as a path
 * and the bytes never leave the OS temp directory under their original name.
 *
 * @param {unknown} fileName
 * @returns {string}
 */
export function sanitizeImportFileName(fileName) {
  // Split on BOTH separators explicitly. `path.basename` is platform-dependent:
  // on POSIX a backslash is an ordinary character, so a Windows-style path
  // (`C:\Users\x\report.csv`) survived intact and the whole string became the
  // display name — CI runs Linux, so the suite failed there while local Windows
  // runs stayed green. `split` always yields at least one element, so `pop()`
  // never returns undefined. This is display-name sanitisation only; the stored
  // file name is never used as a path (see `stageImportFile`).
  const base = (typeof fileName === 'string' ? fileName : '')
    .split(/[\\/]/)
    .pop();
  const cleaned = base.replace(/[\p{Cc}]/gu, '').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 255) : 'import';
}

/**
 * @param {unknown} input
 * @returns {Buffer|null}
 */
function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) return Buffer.from(input);
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return null;
}

/**
 * The accepted parser reports its header mapping either as an ordered list of
 * import fields or as a `field → header label` map. The response publishes the
 * list form, in file order, and `null` when nothing was recognised.
 *
 * @param {object|string[]|null|undefined} detected
 * @returns {string[]|null}
 */
export function toDetectedColumnList(detected) {
  if (Array.isArray(detected)) return detected.length > 0 ? detected : null;
  if (detected && typeof detected === 'object') {
    const fields = Object.keys(detected);
    return fields.length > 0 ? fields : null;
  }
  return null;
}

/**
 * Structural (parse-time) errors are a property of the file's shape and a
 * correction cannot clear them, so a corrected row keeps them. They are
 * recovered exactly by removing the field errors the validator produced for the
 * row's previous values — no second copy is stored and no parser rule is
 * duplicated here.
 *
 * @param {object[]} stored errors currently on the row.
 * @param {object[]} recomputed validator errors for the previous values.
 * @returns {object[]}
 */
export function subtractErrors(stored, recomputed) {
  const remaining = [...stored];
  for (const error of recomputed) {
    const index = remaining.findIndex(
      (candidate) =>
        candidate.field === error.field &&
        candidate.code === error.code &&
        candidate.message === error.message,
    );
    if (index !== -1) remaining.splice(index, 1);
  }
  return remaining;
}

/**
 * BR-3.24 as decided in § 25.4: rows carrying `validationErrors` after
 * validation, recomputed whenever a correction changes a row's errors.
 *
 * @param {object[]} rows
 * @returns {{totalRows: number, validRows: number, invalidRows: number}}
 */
export function countRows(rows) {
  const invalidRows = rows.filter(
    (row) => (row.validationErrors ?? []).length > 0,
  ).length;
  return {
    totalRows: rows.length,
    validRows: rows.length - invalidRows,
    invalidRows,
  };
}

/**
 * Preview/rows projection — the documented row shape (`api_contracts.md` § 4).
 *
 * @param {object} row
 * @returns {object}
 */
export function toRowDTO(row) {
  return {
    id: row.id ?? null,
    rowNumber: row.rowNumber,
    firstName: row.firstName ?? null,
    lastName: row.lastName ?? null,
    email: row.email ?? null,
    studentNumber: row.studentNumber ?? null,
    validationErrors: row.validationErrors ?? [],
    duplicateKind: row.duplicateKind ?? null,
    resolution: row.resolution ?? 'PENDING',
    outcome: row.outcome ?? null,
  };
}

/**
 * The listed row: the row projection plus `raw`.
 *
 * `api_contracts.md` § 4 (L650) publishes the rows endpoint as "row shape as in
 * the preview plus `raw`, `outcome`". `outcome` was returned; `raw` was not, so a
 * PDF row — staged unmapped, with no name, email or number — reached the teacher
 * with nothing to correct *from*. `raw` holds the file's own cells, which is what
 * that row was extracted from and the only thing that makes the correction screen
 * usable.
 *
 * Kept out of `toRowDTO` on purpose: the `PATCH` response describes one corrected
 * row and does not publish `raw`, so widening the shared projection would change
 * a second endpoint's contract for this one's sake.
 *
 * @param {object} row
 * @returns {object}
 */
export function toListedRowDTO(row) {
  return { ...toRowDTO(row), raw: row.raw ?? null };
}

/**
 * Preview projection — the creation response lists the documented row fields and
 * nothing else: the rows are not persisted yet, so there is no id or outcome.
 *
 * @param {object} row
 * @returns {object}
 */
export function toPreviewDTO(row) {
  return {
    rowNumber: row.rowNumber,
    firstName: row.firstName ?? null,
    lastName: row.lastName ?? null,
    email: row.email ?? null,
    studentNumber: row.studentNumber ?? null,
    validationErrors: row.validationErrors ?? [],
    duplicateKind: row.duplicateKind ?? null,
    resolution: row.resolution ?? 'PENDING',
  };
}

/**
 * The only file names this store ever creates: `<uuid>.<csv|pdf>`, generated in
 * `createBatch`.
 *
 * `sweep()` consults it before deleting anything. A staging directory that is
 * shared — even by mistake, as `IMPORT_TEMP_DIR` once was when it defaulted to
 * the bare OS temp root — must never let the TTL sweep remove files it does not
 * own. Naming is the cheapest ownership proof available after a restart, when
 * nothing in memory remembers what was written.
 */
const STAGING_FILE_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:csv|pdf)$/i;

/**
 * @param {string} name
 * @returns {boolean} whether the name is one this store could have generated.
 */
export function isStagingFileName(name) {
  return typeof name === 'string' && STAGING_FILE_NAME.test(name);
}

/**
 * Mutable staging-file helper. File names are generated from the batch id, so a
 * client-supplied name can never reach the filesystem, and every resolved path
 * is proved to stay inside the configured directory.
 *
 * @param {{tempDir?: string, log?: object}} [options]
 * @returns {object} store.
 */
export function createImportFileStore({
  tempDir = config.import.tempDir,
  log = logger,
} = {}) {
  const root = path.resolve(tempDir);

  const resolveInside = (name) => {
    const target = path.resolve(root, name);
    if (!target.startsWith(root + path.sep)) {
      throw new AppError('Refusing a path outside IMPORT_TEMP_DIR', 500, false);
    }
    return target;
  };

  return {
    root,
    /**
     * @param {string} name generated name.
     * @param {Buffer} bytes
     * @returns {Promise<string>} absolute path.
     */
    async write(name, bytes) {
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      const target = resolveInside(name);
      await fs.writeFile(target, bytes, { mode: 0o600 });
      return target;
    },
    /**
     * Best-effort and idempotent: a missing file is success, never an error.
     *
     * @param {string|null|undefined} name
     * @returns {Promise<boolean>} whether a file was removed.
     */
    async remove(name) {
      if (typeof name !== 'string' || name.length === 0) return false;
      try {
        await fs.unlink(resolveInside(name));
        return true;
      } catch (error) {
        if (error.code !== 'ENOENT') {
          log.error('[Import] Failed to delete a staging file');
        }
        return false;
      }
    },
    /**
     * Deletes staging files older than the TTL, including the ones whose batch
     * row was already gone (an orphan sweep).
     *
     * Only names this store generates are candidates (`isStagingFileName`). The
     * directory is private by default, but the sweep is the one operation that
     * deletes files it never saw written, so it proves ownership by name rather
     * than trusting its own configuration.
     *
     * @param {{olderThanMs: number}} options
     * @returns {Promise<number>} files removed.
     */
    async sweep({ olderThanMs }) {
      const cutoff = Date.now() - olderThanMs;
      let removed = 0;
      let entries = [];
      try {
        entries = await fs.readdir(root, { withFileTypes: true });
      } catch (error) {
        if (error.code !== 'ENOENT') {
          log.error('[Import] Failed to list the staging directory');
        }
        return 0;
      }

      const failures = [];
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        if (!isStagingFileName(entry.name)) continue;
        try {
          const target = resolveInside(entry.name);
          const stats = await fs.stat(target);
          if (stats.mtimeMs < cutoff) {
            await fs.unlink(target);
            removed += 1;
          }
        } catch (error) {
          if (error.code !== 'ENOENT') {
            failures.push({ name: entry.name, code: error.code ?? 'UNKNOWN' });
          }
        }
      }

      // One line per sweep instead of one per file, and it carries the reason.
      // A shared directory produced 44 identical lines at boot that named
      // neither the file nor the errno, so the cause was unreadable from logs.
      if (failures.length > 0) {
        const { name, code } = failures[0];
        log.error(
          `[Import] Sweep left ${failures.length} staging file(s) in place (first: ${name}, code=${code})`,
        );
      }

      return removed;
    },
  };
}

/**
 * Batch creation, correction, resolution, confirmation and cancellation.
 *
 * Every collaborator is injectable so the service is testable without a
 * database, a filesystem, a clock or a real provisioning transaction.
 */
export class ImportService {
  constructor({
    db = defaultDb,
    cfg = config.import,
    now = () => new Date(),
    log = logger,
    files = null,
    provision = provisionStudent,
    parseCsv = parseCsvCandidate,
    extractPdf = extractPdfRows,
  } = {}) {
    this.db = db;
    this.cfg = cfg;
    this.now = now;
    this.log = log;
    this.files = files ?? createImportFileStore({ tempDir: cfg.tempDir, log });
    this.provision = provision;
    this.parseCsv = parseCsv;
    this.extractPdf = extractPdf;
  }

  /**
   * Resolves a class the acting teacher owns, or answers the non-disclosing
   * `404` used for every unknown or foreign class (`system_architecture.md` § 6).
   *
   * @param {{classGroupId: string, actingTeacherId: string, allowArchived?: boolean}} params
   * @returns {Promise<object>}
   */
  async loadOwnedClass({
    classGroupId,
    actingTeacherId,
    allowArchived = false,
  }) {
    const classGroup = await this.db.classGroup.findUnique({
      where: { id: classGroupId },
    });
    if (!classGroup || classGroup.teacherId !== actingTeacherId) {
      throw new NotFoundError('Class not found');
    }
    if (!allowArchived && classGroup.status === 'ARCHIVED') {
      throw new ConflictError(
        'Cannot import students into an archived class',
        'CLASS_ARCHIVED',
      );
    }
    return classGroup;
  }

  /**
   * Resolves a batch the acting teacher owns. A batch owned by someone else
   * answers exactly as an unknown one.
   *
   * @param {{batchId: string, actingTeacherId: string}} params
   * @returns {Promise<object>}
   */
  async loadOwnedBatch({ batchId, actingTeacherId }) {
    const batch = await this.db.importBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch || batch.createdByUserId !== actingTeacherId) {
      throw new NotFoundError('Import batch not found');
    }
    return batch;
  }

  /**
   * The only status a row mutation is legal in. `CONFIRMED` is reported through
   * the published idempotency code; every other terminal state — including an
   * `EXPIRED` one the clock has just made true — answers `IMPORT_BATCH_EXPIRED`,
   * the code the registry scopes to "the batch is no longer open for editing".
   *
   * @param {object} batch
   * @param {Date} now
   * @returns {Promise<object>} the batch, proved editable.
   */
  async assertBatchEditable(batch, now) {
    if (batch.status === EDITABLE_STATUS) {
      if (
        batch.expiresAt instanceof Date &&
        batch.expiresAt.getTime() <= now.getTime()
      ) {
        await this.expireBatch(batch);
        throw new ConflictError(
          'This import batch has expired',
          'IMPORT_BATCH_EXPIRED',
        );
      }
      return batch;
    }
    if (batch.status === 'CONFIRMED') {
      throw new ConflictError(
        'This import batch has already been confirmed',
        'IMPORT_BATCH_CONFIRMED',
      );
    }
    throw new ConflictError(
      'This import batch can no longer be modified',
      'IMPORT_BATCH_EXPIRED',
    );
  }

  /**
   * Read ports for the item 3.4 validator. The email lookup is deliberately
   * unfiltered: every existing `User` owning the address is a conflict, whatever
   * its role or activation state (`api_contracts.md` § 4.1).
   *
   * @param {string} classGroupId
   * @returns {object}
   */
  validatorPorts(classGroupId) {
    return {
      classGroupId,
      findUserByEmail: ({ email }) =>
        this.db.user.findUnique({ where: { email }, select: { id: true } }),
      findProfileByStudentNumber: ({ studentNumberNormalized }) =>
        this.db.studentProfile.findFirst({
          where: { studentNumberNormalized },
          select: { id: true },
        }),
      findActiveEnrollment: ({ studentProfileId, classGroupId: target }) =>
        this.db.enrollment.findFirst({
          where: {
            studentProfileId,
            classGroupId: target,
            status: 'ACTIVE',
          },
          select: { id: true },
        }),
    };
  }

  /**
   * @param {object} batch
   * @returns {Promise<object[]>} rows in teacher-visible order.
   */
  async loadBatchRows(batchId) {
    return this.db.importRow.findMany({
      where: { batchId },
      orderBy: { rowNumber: 'asc' },
    });
  }

  /**
   * Validates one row's values in place and computes the stored row fields.
   *
   * @param {{values: object, rowNumber: number, earlierRows: object[], classGroupId: string}} params
   * @returns {Promise<object>}
   */
  async validateValues({ values, rowNumber, earlierRows, classGroupId }) {
    const { rows: validated } = await validateImportRows(
      [{ rowNumber, ...values }],
      { ...this.validatorPorts(classGroupId), earlierRows },
    );
    return validated[0];
  }

  /**
   * Deliverable 1 — batch creation (`api_contracts.md` § 4).
   *
   * @param {object} params
   * @param {string} params.actingTeacherId
   * @param {string} params.classGroupId
   * @param {string} params.fileName client display name, sanitized.
   * @param {'CSV'|'PDF'} params.fileType
   * @param {Buffer|Uint8Array} params.bytes
   * @returns {Promise<{batch: object}>}
   */
  async createBatch({
    actingTeacherId,
    classGroupId,
    fileName,
    fileType,
    bytes,
  } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const classGroup = await this.loadOwnedClass({
      classGroupId,
      actingTeacherId: teacherId,
    });

    const buffer = toBuffer(bytes);
    if (buffer === null) {
      throw new BadRequestError('The uploaded file could not be read');
    }
    if (fileType !== 'CSV' && fileType !== 'PDF') {
      throw new BadRequestError('Unsupported file type');
    }

    const parsed =
      fileType === 'PDF'
        ? await this.parsePdfBuffer(buffer)
        : this.parseCsvBuffer(buffer);

    const rows = await this.stageRows({
      staged: parsed.staged,
      classGroupId: classGroup.id,
    });
    const counters = countRows(rows);

    const createdAt = this.now();
    const expiresAt = new Date(
      createdAt.getTime() + this.cfg.reviewTtlMinutes * 60 * 1000,
    );
    const detectedColumns = parsed.detectedColumns ?? null;
    const previewTruncated = rows.length > IMPORT_PREVIEW_ROWS;
    const tempFile = `${crypto.randomUUID()}.${fileType === 'PDF' ? 'pdf' : 'csv'}`;

    // The staging copy is written before the batch row exists so a crash can
    // only ever leave an orphan file, which the TTL sweep removes.
    await this.files.write(tempFile, buffer);

    let batch;
    try {
      batch = await this.db.$transaction(async (tx) => {
        const created = await tx.importBatch.create({
          data: {
            classGroupId: classGroup.id,
            createdByUserId: teacherId,
            fileName: sanitizeImportFileName(fileName),
            fileType,
            fileSize: buffer.length,
            fileSha256: crypto
              .createHash('sha256')
              .update(buffer)
              .digest('hex'),
            status: 'PARSED',
            totalRows: counters.totalRows,
            validRows: counters.validRows,
            invalidRows: counters.invalidRows,
            expiresAt,
            summary: {
              detectedColumns,
              previewTruncated,
              tempFile,
              ...parsed.parserMeta,
            },
          },
        });
        await tx.importRow.createMany({
          data: rows.map((row) => ({
            batchId: created.id,
            rowNumber: row.rowNumber,
            raw: row.raw,
            firstName: row.firstName,
            lastName: row.lastName,
            email: row.email,
            studentNumber: row.studentNumber,
            validationErrors: row.validationErrors,
            duplicateKind: row.duplicateKind,
            existingStudentProfileId: row.existingStudentProfileId,
            resolution: row.resolution,
          })),
        });
        return created;
      });
    } catch (error) {
      await this.files.remove(tempFile);
      throw error;
    }

    return {
      batch: {
        id: batch.id,
        classGroupId: batch.classGroupId,
        fileName: batch.fileName,
        fileType: batch.fileType,
        status: batch.status,
        expiresAt: batch.expiresAt,
        totalRows: counters.totalRows,
        validRows: counters.validRows,
        invalidRows: counters.invalidRows,
        detectedColumns,
        preview: rows.slice(0, IMPORT_PREVIEW_ROWS).map(toPreviewDTO),
        previewTruncated,
      },
    };
  }

  /**
   * CSV path — the accepted parser's mapping is used as-is.
   *
   * @param {Buffer} buffer
   * @returns {object}
   */
  parseCsvBuffer(buffer) {
    const parsed = this.parseCsv(buffer, { maxRows: this.cfg.maxRows });
    if (!parsed.ok) {
      throw new BadRequestError(
        parsed.fatal?.message ?? 'The CSV file could not be read',
      );
    }
    return {
      detectedColumns: toDetectedColumnList(parsed.header?.detectedColumns),
      parserMeta: {
        delimiter: parsed.delimiter,
        encoding: parsed.encoding,
        headerCells: parsed.header?.cells ?? null,
      },
      staged: parsed.rows.map((row) => ({
        rowNumber: row.rowNumber,
        raw: row.raw,
        values: row.values ?? {},
        parserErrors: row.validationErrors ?? [],
      })),
    };
  }

  /**
   * PDF path — § 25.5: rows are staged unmapped. The extractor's cells are the
   * only content, so every field stays `null` until the teacher supplies it.
   *
   * @param {Buffer} buffer
   * @returns {Promise<object>}
   */
  async parsePdfBuffer(buffer) {
    const extracted = await this.extractPdf(buffer, {
      maxRows: this.cfg.maxRows,
    });
    if (!extracted.ok) {
      throw new BadRequestError(
        extracted.fatal?.message ?? 'The PDF could not be read',
      );
    }
    return {
      detectedColumns: null,
      parserMeta: {
        pageCount: extracted.pageCount,
        ambiguousLines: extracted.ambiguousLines.length,
      },
      staged: extracted.rows.map((row) => ({
        rowNumber: row.rowNumber,
        raw: row.cells,
        values: {
          firstName: null,
          lastName: null,
          email: null,
          studentNumber: null,
        },
        parserErrors: [],
      })),
    };
  }

  /**
   * Validates every staged row in file order and merges the parse-time errors
   * that belong to the file's shape rather than to the row's values.
   *
   * @param {{staged: object[], classGroupId: string}} params
   * @returns {Promise<object[]>}
   */
  async stageRows({ staged, classGroupId }) {
    const { rows: validated } = await validateImportRows(
      staged.map((entry) => ({ rowNumber: entry.rowNumber, ...entry.values })),
      this.validatorPorts(classGroupId),
    );
    const byRowNumber = new Map(
      validated.map((result) => [result.rowNumber, result]),
    );

    return staged.map((entry) => {
      const result = byRowNumber.get(entry.rowNumber) ?? {
        values: entry.values,
        validationErrors: [],
        duplicateKind: null,
        existingStudentProfileId: null,
        resolution: 'PENDING',
      };
      const structural = entry.parserErrors.length > 0;
      return {
        rowNumber: entry.rowNumber,
        raw: entry.raw,
        firstName: result.values.firstName ?? null,
        lastName: result.values.lastName ?? null,
        email: result.values.email ?? null,
        studentNumber: result.values.studentNumber ?? null,
        validationErrors: [...entry.parserErrors, ...result.validationErrors],
        // BR-3.19: a row the file itself broke is invalid and carries no
        // classification or default resolution.
        duplicateKind: structural ? null : result.duplicateKind,
        existingStudentProfileId: structural
          ? null
          : result.existingStudentProfileId,
        resolution: structural ? 'PENDING' : result.resolution,
      };
    });
  }

  /**
   * @param {{batchId: string, actingTeacherId: string}} params
   * @returns {Promise<{batch: object}>}
   */
  async getBatch({ batchId, actingTeacherId } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    const rows = await this.loadBatchRows(batch.id);
    return { batch: this.toBatchDTO(batch, rows) };
  }

  /**
   * @param {object} params
   * @param {string} params.batchId
   * @param {string} params.actingTeacherId
   * @param {{resolution?: string, duplicateKind?: string, page?: number, limit?: number}} [params.filters]
   * @returns {Promise<object>}
   */
  async listRows({ batchId, actingTeacherId, filters = {} } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    const rows = await this.loadBatchRows(batch.id);
    const { resolution, duplicateKind } = filters;
    const filtered = rows.filter(
      (row) =>
        (resolution === undefined || row.resolution === resolution) &&
        (duplicateKind === undefined || row.duplicateKind === duplicateKind),
    );
    const page = filters.page && filters.page > 0 ? filters.page : 1;
    const limit = filters.limit && filters.limit > 0 ? filters.limit : 50;
    const start = (page - 1) * limit;
    return {
      items: filtered.slice(start, start + limit).map(toListedRowDTO),
      total: filtered.length,
      page,
      limit,
    };
  }

  /**
   * Deliverable 3 — a row correction (`api_contracts.md` § 4 `PATCH`). The row
   * is re-validated from the corrected values, its duplicates are recomputed,
   * and an illegal resolution is refused with the published mechanism.
   *
   * @param {object} params
   * @param {string} params.batchId
   * @param {string} params.rowId
   * @param {string} params.actingTeacherId
   * @param {object} params.changes subset of the editable fields plus `resolution`.
   * @returns {Promise<object>}
   */
  async updateRow({ batchId, rowId, actingTeacherId, changes = {} } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    const now = this.now();
    await this.assertBatchEditable(batch, now);

    const rows = await this.loadBatchRows(batch.id);
    const row = rows.find((candidate) => candidate.id === rowId);
    if (!row) throw new NotFoundError('Import row not found');

    if ('resolution' in changes) {
      assertResolutionLegal(row, changes.resolution);
    }

    const values = {
      firstName: row.firstName,
      lastName: row.lastName,
      email: row.email,
      studentNumber: row.studentNumber,
    };
    for (const field of Object.keys(changes)) {
      if (SELECTED_FIELDS.has(field)) values[field] = changes[field] ?? null;
    }

    const earlierRows = rows
      .filter((candidate) => candidate.rowNumber < row.rowNumber)
      .map((candidate) => ({
        rowNumber: candidate.rowNumber,
        firstName: candidate.firstName,
        lastName: candidate.lastName,
        email: candidate.email,
        studentNumber: candidate.studentNumber,
      }));

    // The previous values are re-validated first so the parse-time errors that
    // cannot change are told apart from the field errors that can.
    const previous = await this.validateValues({
      values: {
        firstName: row.firstName,
        lastName: row.lastName,
        email: row.email,
        studentNumber: row.studentNumber,
      },
      rowNumber: row.rowNumber,
      earlierRows,
      classGroupId: batch.classGroupId,
    });
    const structural = subtractErrors(
      row.validationErrors ?? [],
      previous.validationErrors,
    );
    const fresh = await this.validateValues({
      values,
      rowNumber: row.rowNumber,
      earlierRows,
      classGroupId: batch.classGroupId,
    });

    const next = {
      firstName: fresh.values.firstName ?? null,
      lastName: fresh.values.lastName ?? null,
      email: fresh.values.email ?? null,
      studentNumber: fresh.values.studentNumber ?? null,
      validationErrors: [...structural, ...fresh.validationErrors],
    };
    const invalid = next.validationErrors.length > 0;
    next.duplicateKind = invalid ? null : fresh.duplicateKind;
    next.existingStudentProfileId = invalid
      ? null
      : fresh.existingStudentProfileId;
    next.resolution = invalid ? 'PENDING' : fresh.resolution;

    const updated = {
      ...row,
      ...next,
      // A submitted resolution must be legal for the row as it now is. Without
      // one, the stored choice survives a correction unless the correction moved
      // the classification, in which case the recomputed default is the useful
      // state and the old one may no longer mean anything.
      resolution: chooseResolution({
        supplied: changes,
        previous: row,
        next,
      }),
    };
    if ('resolution' in changes) {
      assertResolutionLegal(updated, updated.resolution);
    }

    const recomputed = rows.map((candidate) =>
      candidate.id === row.id ? updated : candidate,
    );
    const counters = countRows(recomputed);

    const saved = await this.db.$transaction(async (tx) => {
      const persisted = await tx.importRow.update({
        where: { id: row.id },
        data: {
          firstName: next.firstName,
          lastName: next.lastName,
          email: next.email,
          studentNumber: next.studentNumber,
          validationErrors: next.validationErrors,
          duplicateKind: next.duplicateKind,
          existingStudentProfileId: next.existingStudentProfileId,
          resolution: updated.resolution,
        },
      });
      await tx.importBatch.update({
        where: { id: batch.id },
        data: {
          totalRows: counters.totalRows,
          validRows: counters.validRows,
          invalidRows: counters.invalidRows,
        },
      });
      return persisted;
    });

    return {
      row: toRowDTO(saved),
      batch: {
        id: batch.id,
        totalRows: counters.totalRows,
        validRows: counters.validRows,
        invalidRows: counters.invalidRows,
      },
    };
  }

  /**
   * Deliverable 4 — bulk resolution (`api_contracts.md` § 4). A set naming an
   * email-conflict row with any resolution other than `SKIP` is refused as a
   * whole: no row in the set is written.
   *
   * @param {object} params
   * @param {string} params.batchId
   * @param {string[]} params.rowIds
   * @param {string} params.resolution
   * @param {string} params.actingTeacherId
   * @returns {Promise<{updated: number, batch: object}>}
   */
  async bulkSetResolution({
    batchId,
    rowIds,
    resolution,
    actingTeacherId,
  } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    await this.assertBatchEditable(batch, this.now());

    if (!Array.isArray(rowIds) || rowIds.length === 0) {
      throw new BadRequestError('At least one row id is required');
    }
    if (rowIds.length > BULK_RESOLUTION_MAX_IDS) {
      throw new BadRequestError(
        `At most ${BULK_RESOLUTION_MAX_IDS} rows can be resolved at once`,
      );
    }
    const rows = await this.loadBatchRows(batch.id);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const targets = [];
    for (const id of rowIds) {
      const row = byId.get(id);
      if (!row) throw new NotFoundError('Import row not found');
      assertResolutionLegal(row, resolution);
      targets.push(row.id);
    }

    const result = await this.db.importRow.updateMany({
      where: { batchId: batch.id, id: { in: targets } },
      data: { resolution },
    });

    return {
      updated: result.count,
      batch: { id: batch.id, resolution },
    };
  }

  /**
   * Deliverable 5 — confirmation (`api_contracts.md` § 4). `PARSED → CONFIRMED`
   * is a compare-and-set, so a concurrent confirm, cancel or expiry cannot
   * provision anything twice; a second confirm on a confirmed batch returns the
   * stored counts.
   *
   * @param {object} params
   * @param {string} params.batchId
   * @param {string} params.actingTeacherId
   * @param {boolean} [params.acknowledgeSkipped]
   * @param {{ipAddress?: string, userAgent?: string}} [params.actor]
   * @returns {Promise<object>}
   */
  async confirmBatch({
    batchId,
    actingTeacherId,
    acknowledgeSkipped = false,
    actor,
  } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    const now = this.now();

    if (batch.status === 'CONFIRMED') {
      return this.confirmedResult(batch, [], true);
    }
    await this.assertBatchEditable(batch, now);

    const rows = await this.loadBatchRows(batch.id);
    const counters = countRows(rows);

    const unresolved = rows.filter(
      (row) =>
        (row.validationErrors ?? []).length === 0 &&
        (row.resolution ?? 'PENDING') === 'PENDING',
    );
    if (unresolved.length > 0) {
      throw createValidationError([
        { path: ['resolution'], message: UNRESOLVED_ROWS_MESSAGE },
      ]);
    }
    if (counters.invalidRows > 0 && acknowledgeSkipped !== true) {
      throw createValidationError([
        { path: ['acknowledgeSkipped'], message: ACKNOWLEDGE_SKIPPED_MESSAGE },
      ]);
    }

    // The CAS is the concurrency gate: exactly one caller moves PARSED onward.
    const claimed = await this.db.importBatch.updateMany({
      where: {
        id: batch.id,
        status: EDITABLE_STATUS,
        expiresAt: { gt: now },
      },
      data: { status: 'CONFIRMED', confirmedAt: now },
    });
    if (claimed.count !== 1) {
      const current = await this.db.importBatch.findUnique({
        where: { id: batch.id },
      });
      if (current?.status === 'CONFIRMED') {
        return this.confirmedResult(current, [], true);
      }
      throw new ConflictError(
        'This import batch can no longer be confirmed',
        current?.status === 'EXPIRED'
          ? 'IMPORT_BATCH_EXPIRED'
          : 'IMPORT_BATCH_CONFIRMED',
      );
    }

    const classGroup = await this.loadOwnedClass({
      classGroupId: batch.classGroupId,
      actingTeacherId: teacherId,
      allowArchived: true,
    });
    const studentRoleId = await this.resolveStudentRoleId();

    return this.provisionRows({
      batch,
      classGroup,
      studentRoleId,
      rows,
      counters,
      teacherId,
      actor,
      now,
    });
  }

  /**
   * Confirms a batch in chunks of at most `IMPORT_CHUNK_SIZE` rows (BR-3.23).
   * A failing chunk marks the batch `FAILED`, keeps every already-committed row
   * and reports the failing rows; nothing already imported is rolled back.
   *
   * @param {object} params
   * @returns {Promise<object>}
   */
  async provisionRows({
    batch,
    classGroup,
    studentRoleId,
    rows,
    counters,
    teacherId,
    actor,
    now,
  }) {
    const actionable = rows.filter((row) =>
      PROVISIONING_RESOLUTIONS.has(row.resolution),
    );
    const failures = [];
    const credentials = [];
    const byOutcome = new Map();

    const record = (rowId, outcome) => {
      const list = byOutcome.get(outcome) ?? [];
      list.push(rowId);
      byOutcome.set(outcome, list);
    };

    for (let start = 0; start < actionable.length; start += IMPORT_CHUNK_SIZE) {
      const chunk = actionable.slice(start, start + IMPORT_CHUNK_SIZE);
      try {
        await this.db.$transaction(async (tx) => {
          for (const row of chunk) {
            const outcome = await this.provisionRow({
              tx,
              row,
              classGroup,
              studentRoleId,
              teacherId,
              actor,
              credentials,
            });
            record(row.id, outcome);
          }
        });
      } catch {
        for (const row of chunk) record(row.id, 'FAILED');
        failures.push(
          ...chunk.map((row) => ({
            rowId: row.id,
            rowNumber: row.rowNumber,
            message: 'This row could not be imported.',
          })),
        );
        this.log.error(
          `[Import] Confirmation chunk failed for batch ${batch.id}`,
        );
        await this.finalizeBatch({
          batch,
          byOutcome,
          status: 'FAILED',
          now,
        });
        return this.failedResult(batch, failures);
      }
    }

    for (const row of rows) {
      if (!PROVISIONING_RESOLUTIONS.has(row.resolution)) {
        record(row.id, 'SKIPPED');
      }
    }

    const confirmed = await this.finalizeBatch({
      batch,
      rows,
      byOutcome,
      status: 'CONFIRMED',
      now,
    });

    return {
      ...this.confirmedResult(
        { ...batch, status: 'CONFIRMED', confirmedAt: now },
        failures,
        false,
      ),
      batch: {
        ...confirmed,
        totalRows: counters.totalRows,
        validRows: counters.validRows,
        invalidRows: counters.invalidRows,
      },
      credentials,
    };
  }

  /**
   * Provisions one row inside the caller's chunk transaction, reusing
   * `provisionStudent` for account creation, role assignment, profile, initial
   * enrollment and the creation audit row.
   *
   * @param {object} params
   * @returns {Promise<string>} the row outcome.
   */
  async provisionRow({
    tx,
    row,
    classGroup,
    studentRoleId,
    teacherId,
    actor,
    credentials,
  }) {
    if (row.resolution === 'CREATE') {
      const temporaryPassword = generateTemporaryPassword();
      const temporaryPasswordHash = await hashPassword(temporaryPassword);
      const unusablePasswordHash = await hashPassword(
        crypto.randomBytes(32).toString('hex'),
      );

      for (
        let attempt = 0;
        attempt < MAX_STUDENT_NUMBER_ATTEMPTS;
        attempt += 1
      ) {
        const studentNumber = generateStudentNumber();
        try {
          const { profile } = await this.provision({
            actingTeacherId: teacherId,
            classGroup,
            studentRoleId,
            data: { firstName: row.firstName, lastName: row.lastName },
            accountEmail: row.email,
            studentNumber,
            temporaryPasswordHash,
            unusablePasswordHash,
            actor,
            tx,
          });
          // One-time handoff only: the plaintext lives in this return value and
          // nowhere else. It is never persisted, logged or re-readable.
          credentials.push({
            rowNumber: row.rowNumber,
            studentProfileId: profile.id,
            studentNumber: profile.studentNumber,
            email: profile.user?.email ?? row.email,
            temporaryPassword,
          });
          await tx.importRow.update({
            where: { id: row.id },
            data: { outcome: 'CREATED' },
          });
          return 'CREATED';
        } catch (error) {
          if (
            !isStudentNumberCollision(error) ||
            attempt === MAX_STUDENT_NUMBER_ATTEMPTS - 1
          ) {
            throw error;
          }
        }
      }
      throw new AppError(
        'A collision-free student number could not be allocated',
        503,
        true,
        'STUDENT_NUMBER_ALLOCATION_FAILED',
      );
    }

    if (row.resolution === 'ENROLL_EXISTING') {
      if (!row.existingStudentProfileId) {
        throw new BadRequestError(
          'This row has no existing student to enroll (DEC-10)',
        );
      }
      const enrollment = await tx.enrollment.create({
        data: {
          studentProfileId: row.existingStudentProfileId,
          classGroupId: classGroup.id,
          status: 'ACTIVE',
          createdByUserId: teacherId,
        },
      });
      await AuditService.log(
        {
          userId: teacherId,
          action: AuditAction.ENROLLMENT_CREATED,
          ipAddress: actor?.ipAddress,
          userAgent: actor?.userAgent,
          details: {
            enrollmentId: enrollment.id,
            studentProfileId: row.existingStudentProfileId,
            classGroupId: classGroup.id,
          },
        },
        tx,
      );
      await tx.importRow.update({
        where: { id: row.id },
        data: { outcome: 'ENROLLED' },
      });
      return 'ENROLLED';
    }

    // UPDATE_EXISTING — BR-3.26: profile fields only. The import never touches a
    // result, and it never rewrites `studentNumber` (DEC-4).
    await tx.studentProfile.update({
      where: { id: row.existingStudentProfileId },
      data: { firstName: row.firstName, lastName: row.lastName },
    });
    await AuditService.log(
      {
        userId: teacherId,
        action: AuditAction.STUDENT_UPDATED,
        ipAddress: actor?.ipAddress,
        userAgent: actor?.userAgent,
        details: {
          studentProfileId: row.existingStudentProfileId,
          fields: ['firstName', 'lastName'],
        },
      },
      tx,
    );
    await tx.importRow.update({
      where: { id: row.id },
      data: { outcome: 'UPDATED' },
    });
    return 'UPDATED';
  }

  /**
   * Writes every row outcome and the batch counters once provisioning is over.
   *
   * @param {object} params
   * @returns {Promise<object>} the batch counts.
   */
  async finalizeBatch({ batch, byOutcome, status, now }) {
    const counts = {
      createdCount: (byOutcome.get('CREATED') ?? []).length,
      enrolledCount: (byOutcome.get('ENROLLED') ?? []).length,
      skippedCount: (byOutcome.get('SKIPPED') ?? []).length,
      failedCount: (byOutcome.get('FAILED') ?? []).length,
    };

    await this.db.$transaction(async (tx) => {
      for (const [outcome, ids] of byOutcome.entries()) {
        if (ids.length === 0) continue;
        await tx.importRow.updateMany({
          where: { batchId: batch.id, id: { in: ids } },
          data: { outcome },
        });
      }
      await tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status,
          createdCount: counts.createdCount,
          enrolledCount: counts.enrolledCount,
          skippedCount: counts.skippedCount,
          ...(status === 'CONFIRMED' ? { confirmedAt: now } : {}),
        },
      });
    });

    return {
      id: batch.id,
      status,
      confirmedAt: status === 'CONFIRMED' ? now : batch.confirmedAt,
      ...counts,
    };
  }

  /**
   * @param {object} batch
   * @param {object[]} failures
   * @param {boolean} alreadyConfirmed
   * @returns {object}
   */
  confirmedResult(batch, failures, alreadyConfirmed) {
    return {
      alreadyConfirmed,
      batch: {
        id: batch.id,
        status: 'CONFIRMED',
        confirmedAt: batch.confirmedAt,
        createdCount: batch.createdCount ?? 0,
        enrolledCount: batch.enrolledCount ?? 0,
        skippedCount: batch.skippedCount ?? 0,
        failedCount: 0,
      },
      failures,
    };
  }

  /**
   * @param {object} batch
   * @param {object[]} failures
   * @returns {object}
   */
  failedResult(batch, failures) {
    return {
      alreadyConfirmed: false,
      batch: {
        id: batch.id,
        status: 'FAILED',
        confirmedAt: null,
        createdCount: null,
        enrolledCount: null,
        skippedCount: null,
        failedCount: failures.length,
      },
      failures,
    };
  }

  /**
   * Deliverable 6 — cancellation (`api_contracts.md` § 4). The staging file is
   * deleted whether or not the batch was still open.
   *
   * @param {{batchId: string, actingTeacherId: string}} params
   * @returns {Promise<{batch: object}>}
   */
  async cancelBatch({ batchId, actingTeacherId } = {}) {
    const teacherId = assertActingTeacher(actingTeacherId);
    const batch = await this.loadOwnedBatch({
      batchId,
      actingTeacherId: teacherId,
    });
    const now = this.now();

    if (batch.status !== 'CANCELLED') {
      await this.assertBatchEditable(batch, now);
      const cancelled = await this.db.importBatch.updateMany({
        where: { id: batch.id, status: EDITABLE_STATUS },
        data: { status: 'CANCELLED' },
      });
      if (cancelled.count !== 1) {
        throw new ConflictError(
          'This import batch can no longer be cancelled',
          'IMPORT_BATCH_EXPIRED',
        );
      }
    }

    await this.files.remove(batch.summary?.tempFile);
    return {
      batch: {
        id: batch.id,
        status: 'CANCELLED',
        expiresAt: batch.expiresAt,
      },
    };
  }

  /**
   * BR-3.27 — the batch is past its review TTL. Called by the clock check and by
   * the cleanup job; the compare-and-set keeps one winner.
   *
   * @param {object} batch
   * @returns {Promise<boolean>} whether this call expired it.
   */
  async expireBatch(batch) {
    const expired = await this.db.importBatch.updateMany({
      where: { id: batch.id, status: EDITABLE_STATUS },
      data: { status: 'EXPIRED' },
    });
    await this.files.remove(batch.summary?.tempFile);
    return expired.count === 1;
  }

  /**
   * @returns {Promise<string>} the seeded student role id.
   */
  async resolveStudentRoleId() {
    const role = await this.db.userRole.findUnique({
      where: { name: STUDENT_ROLE_NAME },
      select: { id: true },
    });
    if (!role) {
      throw new AppError(
        `The ${STUDENT_ROLE_NAME} role is not seeded; run "npm run seed:roles"`,
        500,
        true,
        'ROLE_NOT_SEEDED',
      );
    }
    return role.id;
  }

  /**
   * @param {object} batch
   * @param {object[]} rows
   * @returns {object}
   */
  toBatchDTO(batch, rows) {
    const counters = countRows(rows);
    return {
      id: batch.id,
      classGroupId: batch.classGroupId,
      fileName: batch.fileName,
      fileType: batch.fileType,
      status: batch.status,
      expiresAt: batch.expiresAt,
      confirmedAt: batch.confirmedAt ?? null,
      totalRows: counters.totalRows,
      validRows: counters.validRows,
      invalidRows: counters.invalidRows,
      createdCount: batch.createdCount ?? null,
      enrolledCount: batch.enrolledCount ?? null,
      skippedCount: batch.skippedCount ?? null,
      failedCount: rows.filter((row) => row.outcome === 'FAILED').length,
      detectedColumns: batch.summary?.detectedColumns ?? null,
    };
  }
}

/**
 * § 25.2/§ 22.1 — `PENDING` would leave a row without the resolution
 * confirmation requires, so it is refused everywhere, for every row. The rest of
 * the accepted set comes from the item 3.4 predicate, which restricts only what
 * § 22.1 ratified: `SKIP` alone for an email-conflict row.
 *
 * @param {object} row
 * @param {unknown} resolution
 */
function assertResolutionLegal(row, resolution) {
  if (resolution === 'PENDING' || resolution === undefined) {
    throw refusedResolution();
  }
  if (!isResolutionLegalForRow(row, resolution)) {
    throw refusedResolution();
  }
}

/**
 * Which resolution a corrected row carries: the submitted one, else the stored
 * one, else — when the correction changed the classification — the recomputed
 * default. A row that became an email conflict can therefore never keep a value
 * § 22.1 forbids.
 *
 * @param {{supplied: object, previous: object, next: object}} params
 * @returns {string}
 */
function chooseResolution({ supplied, previous, next }) {
  if ('resolution' in supplied) return supplied.resolution;
  const moved =
    (previous.duplicateKind ?? null) !== (next.duplicateKind ?? null) ||
    (previous.existingStudentProfileId ?? null) !==
      (next.existingStudentProfileId ?? null);
  return moved ? next.resolution : (previous.resolution ?? 'PENDING');
}

/**
 * @returns {Error} the published `400 VALIDATION_FAILED` envelope.
 */
function refusedResolution() {
  return createValidationError([
    { path: ['resolution'], message: RESOLUTION_REFUSED_MESSAGE },
  ]);
}

/**
 * Removes the staging file of every batch past its TTL and sweeps orphans.
 * Mirrors `cleanupExpiredTokens`: it never throws, so a failing sweep cannot
 * take the process down.
 *
 * @param {object} [options]
 * @returns {Promise<{expiredCount: number, deletedFiles: number}>}
 */
export async function cleanupExpiredImportBatches({
  // `defaultDb`, the name this file imports at the top. It was `prisma`, a bare
  // identifier that resolves to nothing - except in development, where
  // `core/config/prisma.js` assigns `globalThis.prisma`. In production that
  // assignment is skipped, so the default parameter threw a ReferenceError
  // before the body's try/catch could honour the "never throws" contract above:
  // `startImportCleanupTask` calls this with no arguments from the `app.listen`
  // callback, the rejected promise was unhandled, and the process shut down
  // seconds after it started listening.
  db = defaultDb,
  cfg = config.import,
  now = () => new Date(),
  log = logger,
  files = null,
} = {}) {
  const store = files ?? createImportFileStore({ tempDir: cfg.tempDir, log });
  try {
    const at = now();
    const expired = await db.importBatch.findMany({
      where: { status: EDITABLE_STATUS, expiresAt: { lt: at } },
      select: { id: true, summary: true },
      take: 500,
    });

    let expiredCount = 0;
    for (const batch of expired) {
      const result = await db.importBatch.updateMany({
        where: { id: batch.id, status: EDITABLE_STATUS },
        data: { status: 'EXPIRED' },
      });
      if (result.count === 1) expiredCount += 1;
      await store.remove(batch.summary?.tempFile);
    }

    const deletedFiles = await store.sweep({
      olderThanMs: cfg.reviewTtlMinutes * 60 * 1000,
    });

    if (expiredCount > 0 || deletedFiles > 0) {
      log.info(
        `[Cleanup] Expired ${expiredCount} import batch(es) and removed ${deletedFiles} staging file(s).`,
      );
    }
    return { expiredCount, deletedFiles };
  } catch {
    log.error('[Cleanup] Failed to expire import batches');
    return { expiredCount: 0, deletedFiles: 0 };
  }
}

/**
 * Starts the periodic staging cleanup, mirroring `startTokenCleanupTask`.
 *
 * @param {number} [intervalMs] interval in milliseconds.
 * @param {Function} [cleanup] the sweep, injectable for tests.
 * @returns {NodeJS.Timeout}
 */
export function startImportCleanupTask(
  intervalMs = IMPORT_CLEANUP_INTERVAL_MS,
  cleanup = cleanupExpiredImportBatches,
) {
  logger.info(
    `[Cleanup] Starting background import staging cleanup task (Interval: ${intervalMs / (1000 * 60)}min)`,
  );
  cleanup();
  return setInterval(cleanup, intervalMs);
}

export const importService = new ImportService();
