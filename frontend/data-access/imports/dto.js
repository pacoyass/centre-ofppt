import "server-only";

/**
 * Import DTO mappers — the security boundary between the Express payload and the
 * UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Every field is copied explicitly, so a backend field added later cannot reach a
 * component unless it is mapped here. Two things are deliberately **not** mapped:
 *
 * - `summary.tempFile` — the staging file name. It is a path fragment, lives only
 *   on the batch row, and no screen has a use for it.
 * - `fileSha256` — a content fingerprint. It never reaches the API today, and
 *   mapping it would make it reachable the moment it did.
 *
 * `temporaryPassword` **is** mapped, in one function only (`mapToImportConfirmDTO`).
 * It is the credential handoff — the single place the plaintext is meant to
 * travel — and confining it to that mapper is what keeps it out of every other
 * response the UI handles.
 */

const IMPORT_STATUSES = [
  "PARSED",
  "CONFIRMED",
  "CANCELLED",
  "EXPIRED",
  "FAILED",
];

const FILE_TYPES = ["CSV", "PDF"];

const RESOLUTIONS = [
  "PENDING",
  "CREATE",
  "ENROLL_EXISTING",
  "UPDATE_EXISTING",
  "SKIP",
];

const DUPLICATE_KINDS = [
  "NONE",
  "IN_FILE",
  "EXISTING_STUDENT",
  "ALREADY_ENROLLED",
];

const OUTCOMES = ["CREATED", "ENROLLED", "UPDATED", "SKIPPED", "FAILED"];

const toCount = (value) => (Number.isFinite(value) ? value : 0);

const toText = (value) => (typeof value === "string" ? value : "");

const toNullableText = (value) =>
  typeof value === "string" && value.length > 0 ? value : null;

const toNullableCount = (value) => (Number.isFinite(value) ? value : null);

/**
 * Keeps an enum stable: an unexpected value is not invented, it becomes the
 * documented first state. A screen that renders a badge must never receive a
 * string no badge knows.
 */
const toEnum = (values, value, fallback) =>
  values.includes(value) ? value : fallback;

/**
 * `validationErrors` arrives as `{ field, code, message }` (§ 4.1). Only those
 * three are mapped, and only when they are strings.
 */
const toValidationErrors = (value) =>
  Array.isArray(value)
    ? value
        .filter((entry) => entry && typeof entry === "object")
        .map((entry) => ({
          field: toText(entry.field),
          code: toText(entry.code),
          message: toText(entry.message),
        }))
    : [];

/**
 * @param {object|null|undefined} batch from `GET /api/imports/:batchId`
 * @returns {object|null}
 */
export function mapToImportBatchDTO(batch) {
  if (!batch?.id) return null;

  return {
    id: batch.id,
    classGroupId: toText(batch.classGroupId),
    fileName: toText(batch.fileName),
    fileType: toEnum(FILE_TYPES, batch.fileType, FILE_TYPES[0]),
    status: toEnum(IMPORT_STATUSES, batch.status, IMPORT_STATUSES[0]),
    expiresAt: batch.expiresAt ?? null,
    confirmedAt: batch.confirmedAt ?? null,
    totalRows: toCount(batch.totalRows),
    validRows: toCount(batch.validRows),
    invalidRows: toCount(batch.invalidRows),
    createdCount: toNullableCount(batch.createdCount),
    enrolledCount: toNullableCount(batch.enrolledCount),
    skippedCount: toNullableCount(batch.skippedCount),
    failedCount: toCount(batch.failedCount),
    // `{ firstName: 'Prénom', ... }` or null when no column was recognised.
    detectedColumns: batch.detectedColumns ?? null,
  };
}

/**
 * A preview row — `POST /api/imports` only. No `id`: the row is not persisted yet.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToImportPreviewRowDTO(row) {
  if (!row || !Number.isFinite(row.rowNumber)) return null;

  return {
    rowNumber: row.rowNumber,
    firstName: toNullableText(row.firstName),
    lastName: toNullableText(row.lastName),
    email: toNullableText(row.email),
    studentNumber: toNullableText(row.studentNumber),
    validationErrors: toValidationErrors(row.validationErrors),
    duplicateKind: row.duplicateKind
      ? toEnum(DUPLICATE_KINDS, row.duplicateKind, DUPLICATE_KINDS[0])
      : null,
    resolution: toEnum(RESOLUTIONS, row.resolution, RESOLUTIONS[0]),
  };
}

/**
 * A persisted row — `GET /api/imports/:batchId/rows`.
 *
 * `raw` carries the file's own cells (`{ cells: [...] }` for a PDF row). A PDF row
 * is staged unmapped, so this is the only thing the correction screen can show
 * for it; it is file content, never an internal identifier.
 *
 * @param {object|null|undefined} row
 * @returns {object|null}
 */
export function mapToImportRowDTO(row) {
  if (!row?.id) return null;

  return {
    id: row.id,
    rowNumber: Number.isFinite(row.rowNumber) ? row.rowNumber : 0,
    firstName: toNullableText(row.firstName),
    lastName: toNullableText(row.lastName),
    email: toNullableText(row.email),
    studentNumber: toNullableText(row.studentNumber),
    validationErrors: toValidationErrors(row.validationErrors),
    duplicateKind: row.duplicateKind
      ? toEnum(DUPLICATE_KINDS, row.duplicateKind, DUPLICATE_KINDS[0])
      : null,
    resolution: toEnum(RESOLUTIONS, row.resolution, RESOLUTIONS[0]),
    outcome: row.outcome ? toEnum(OUTCOMES, row.outcome, OUTCOMES[0]) : null,
    raw: row.raw ?? null,
  };
}

/**
 * @param {object|null|undefined} page from `GET /api/imports/:batchId/rows`
 * @returns {{ items: object[], total: number, page: number, limit: number }}
 */
export function mapToImportRowsPageDTO(page) {
  const items = Array.isArray(page?.items)
    ? page.items.map(mapToImportRowDTO).filter(Boolean)
    : [];

  return {
    items,
    total: toCount(page?.total),
    page: Number.isFinite(page?.page) && page.page > 0 ? page.page : 1,
    limit: Number.isFinite(page?.limit) && page.limit > 0 ? page.limit : 50,
  };
}

/**
 * One credential of the handoff (`credential_handoff_contract.md` § 2).
 *
 * `temporaryPassword` lives here and nowhere else in this module.
 *
 * @param {object|null|undefined} entry
 * @returns {object|null}
 */
export function mapToImportedCredentialDTO(entry) {
  if (!entry || !Number.isFinite(entry.rowNumber)) return null;

  return {
    rowNumber: entry.rowNumber,
    studentProfileId: toNullableText(entry.studentProfileId),
    studentNumber: toNullableText(entry.studentNumber),
    email: toNullableText(entry.email),
    temporaryPassword: toNullableText(entry.temporaryPassword),
  };
}

/**
 * The confirm result, including the one-time credentials.
 *
 * A repeat confirm (the `409` branch) carries none: `credentials` is absent there,
 * and mapping it to `[]` would say "no student was created" rather than "the view
 * is not repeatable".
 *
 * @param {object|null|undefined} result
 * @param {{ includeCredentials?: boolean }} [options]
 * @returns {object|null}
 */
export function mapToImportConfirmDTO(
  result,
  { includeCredentials = true } = {},
) {
  const batch = mapToImportBatchDTO(result?.batch);
  if (!batch) return null;

  const dto = {
    alreadyConfirmed: result.alreadyConfirmed === true,
    batch,
    failures: Array.isArray(result.failures) ? result.failures.length : 0,
  };

  if (includeCredentials && Array.isArray(result.credentials)) {
    dto.credentials = result.credentials
      .map(mapToImportedCredentialDTO)
      .filter(Boolean);
  }

  return dto;
}
