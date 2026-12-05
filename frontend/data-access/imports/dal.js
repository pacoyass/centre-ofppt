import "server-only";

import { verifySession } from "@/data-access/auth/dal";
import { getCsrfConfig } from "@/lib/actions";
import { apiRequest } from "../api-client";
import {
  mapToImportBatchDTO,
  mapToImportConfirmDTO,
  mapToImportPreviewRowDTO,
  mapToImportRowsPageDTO,
} from "./dto";

/**
 * Imports DAL — the only module that talks to `/api/imports`
 * (`api_contracts.md` § 4; AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * Reads and writes both go through `apiRequest`, so the documented
 * `{ status: 'success' | 'error' }` envelope is mapped once, and every response is
 * shaped by `dto.js` before it leaves this module.
 *
 * Mutations re-verify the session and fetch a CSRF token *here*, inside the
 * transport (rule 4). A page-level guard is not enough: server actions are
 * reachable by direct POST.
 *
 * ## Two things this module does that `classes/dal.js` does not
 *
 * 1. **One call sends multipart.** `createImportBatch` builds a `FormData` and
 *    hands it to `apiRequest`, which now forwards it untouched so `fetch` can set
 *    the boundary. No second transport exists.
 * 2. **One failure carries a body.** A repeat confirm answers
 *    `409 IMPORT_BATCH_CONFIRMED` *with the stored counts*, so `apiRequest` is
 *    asked to keep an error envelope's `data`; `confirmImportBatch` turns that
 *    case into a successful read rather than an error (see below).
 *
 * ## No `cache()` on any read
 * A batch changes under the reader: confirming or cancelling it invalidates the
 * metadata, the counters and every row. `classes/dal.js` caches its detail read
 * because a class changes rarely; here a cached batch would be a stale screen
 * showing "PARSED" after a successful confirm.
 */

const IMPORTS_PATH = "/imports";

/** Result kinds a read can produce. */
export const IMPORT_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

const SESSION_EXPIRED = "Your session has expired. Sign in again to continue.";

const CSRF_UNAVAILABLE =
  "A secure request could not be prepared. Reload the page and try again.";

/**
 * Builds the rows query string from already-validated options.
 *
 * @param {{ resolution?: string, duplicateKind?: string, page?: number,
 *   limit?: number }} filters
 * @returns {string}
 */
function toQueryString(filters = {}) {
  const params = new URLSearchParams();

  if (filters.resolution) params.set("resolution", filters.resolution);
  if (filters.duplicateKind) params.set("duplicateKind", filters.duplicateKind);
  if (filters.page) params.set("page", String(filters.page));
  if (filters.limit) params.set("limit", String(filters.limit));

  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

/** CSRF headers every mutation carries, or `null` when they could not be built. */
async function csrfHeaders() {
  const csrfConfig = await getCsrfConfig();

  if (csrfConfig.message) return null;

  return {
    "X-CSRF-Token": csrfConfig.csrfToken,
    Cookie: csrfConfig.cookieHeader,
  };
}

/**
 * Performs one authenticated, CSRF-protected mutation.
 *
 * @param {string} path resource path below `/imports`
 * @param {string} method
 * @param {object|FormData} [body]
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   data?: object }>}
 */
async function mutate(path, method, body) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { success: false, message: SESSION_EXPIRED };
  }

  const headers = await csrfHeaders();

  if (!headers) {
    return { success: false, message: CSRF_UNAVAILABLE };
  }

  const result = await apiRequest(path, {
    accessToken: session.accessToken,
    method,
    body,
    headers,
  });

  if (!result.ok) {
    return {
      success: false,
      message: result.message || "The request could not be completed.",
      status: result.status,
      // Field-level refusals (`400 VALIDATION_FAILED` with `errors`) carry the
      // per-field detail the UI needs to place a message on the right input.
      errors: result.error?.errors ?? undefined,
      data: result.data ?? undefined,
    };
  }

  return { success: true, message: "", data: result.data ?? {} };
}

/**
 * Shared read transport: session, request, and the two states every read can hit.
 *
 * @param {string} path
 * @returns {Promise<{ state: string, data?: object, message?: string }>}
 */
async function read(path) {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return { state: IMPORT_READ_STATE.UNAUTHENTICATED };
  }

  const result = await apiRequest(path, { accessToken: session.accessToken });

  if (!result.ok) {
    // A batch owned by another teacher answers 404 by design, so "not found" here
    // means both "does not exist" and "not yours" — never distinguished.
    return {
      state:
        result.status === 404
          ? IMPORT_READ_STATE.NOT_FOUND
          : IMPORT_READ_STATE.ERROR,
      message: result.message,
    };
  }

  return { state: IMPORT_READ_STATE.OK, data: result.data };
}

/**
 * Uploads a CSV/PDF and creates the reviewable batch.
 *
 * The file is the teacher's own `File` from the form; nothing here reads it, and
 * the backend re-validates its content (magic bytes) rather than trusting the
 * name or the declared type.
 *
 * @param {{ classGroupId: string, file: File }} input
 * @returns {Promise<{ success: boolean, message: string, batch?: object|null,
 *   preview?: object[], previewTruncated?: boolean }>}
 */
export async function createImportBatchDAL({ classGroupId, file }) {
  if (!(file instanceof File) || file.size === 0) {
    return { success: false, message: "Choose a CSV or PDF file to import." };
  }

  const form = new FormData();
  // Order matters only to the backend's parser, which reads fields after the
  // multipart parse regardless of position.
  form.append("classGroupId", classGroupId);
  form.append("file", file, file.name);

  const result = await mutate(IMPORTS_PATH, "POST", form);

  if (!result.success) return result;

  const batch = mapToImportBatchDTO(result.data?.batch);

  if (!batch) {
    return {
      success: false,
      message: "The import batch could not be read.",
    };
  }

  const preview = Array.isArray(result.data?.batch?.preview)
    ? result.data.batch.preview.map(mapToImportPreviewRowDTO).filter(Boolean)
    : [];

  return {
    success: true,
    message: "",
    batch,
    preview,
    previewTruncated: result.data?.batch?.previewTruncated === true,
  };
}

/**
 * @param {string} batchId
 * @returns {Promise<{ state: string, batch?: object|null, message?: string }>}
 */
export async function getImportBatchDAL(batchId) {
  if (!batchId) return { state: IMPORT_READ_STATE.NOT_FOUND };

  const result = await read(`${IMPORTS_PATH}/${encodeURIComponent(batchId)}`);

  if (result.state !== IMPORT_READ_STATE.OK) {
    return { state: result.state, batch: null, message: result.message };
  }

  const batch = mapToImportBatchDTO(result.data?.batch);

  if (!batch) {
    return {
      state: IMPORT_READ_STATE.ERROR,
      batch: null,
      message: "The import batch could not be read.",
    };
  }

  return { state: IMPORT_READ_STATE.OK, batch };
}

/**
 * @param {string} batchId
 * @param {{ resolution?: string, duplicateKind?: string, page?: number,
 *   limit?: number }} [filters]
 * @returns {Promise<{ state: string, rows?: object, message?: string }>}
 */
export async function listImportRowsDAL(batchId, filters = {}) {
  if (!batchId) return { state: IMPORT_READ_STATE.NOT_FOUND };

  const path = `${IMPORTS_PATH}/${encodeURIComponent(batchId)}/rows${toQueryString(filters)}`;
  const result = await read(path);

  if (result.state !== IMPORT_READ_STATE.OK) {
    return { state: result.state, message: result.message };
  }

  return {
    state: IMPORT_READ_STATE.OK,
    rows: mapToImportRowsPageDTO(result.data),
  };
}

/**
 * Corrects one row. The backend re-validates it and recomputes the duplicates and
 * the batch counters, so the returned batch is the fresh one.
 *
 * @param {string} batchId
 * @param {string} rowId
 * @param {object} changes subset of the editable fields plus `resolution`
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   row?: object|null, batch?: object|null, errors?: object[] }>}
 */
export async function updateImportRowDAL(batchId, rowId, changes) {
  const result = await mutate(
    `${IMPORTS_PATH}/${encodeURIComponent(batchId)}/rows/${encodeURIComponent(rowId)}`,
    "PATCH",
    changes,
  );

  if (!result.success) {
    // Field-level refusals (an illegal `resolution`, say) arrive in `errors` and
    // belong beside the row, not in a page banner.
    return result;
  }

  return {
    success: true,
    message: "",
    row: mapToImportRowsPageDTO({
      items: result.data?.row ? [result.data.row] : [],
    }).items[0],
    batch: mapToImportBatchDTO(result.data?.batch),
  };
}

/**
 * Applies one resolution to many rows. The backend refuses the whole request when
 * any named row is an email conflict resolved to anything but `SKIP`, and writes
 * nothing in that case.
 *
 * @param {string} batchId
 * @param {{ rowIds: string[], resolution: string }} input
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   updated?: number, batch?: object|null }>}
 */
export async function bulkResolveImportRowsDAL(
  batchId,
  { rowIds, resolution },
) {
  const result = await mutate(
    `${IMPORTS_PATH}/${encodeURIComponent(batchId)}/rows/bulk-resolution`,
    "POST",
    { rowIds, resolution },
  );

  if (!result.success) return result;

  return {
    success: true,
    message: "",
    updated: Number.isFinite(result.data?.updated) ? result.data.updated : 0,
    batch: mapToImportBatchDTO(result.data?.batch),
  };
}

/**
 * Confirms the batch and returns the one-time credentials.
 *
 * A repeat confirm is not an error here. The backend answers
 * `409 IMPORT_BATCH_CONFIRMED` with the stored counts so a client that lost the
 * first response can still show them; the DAL maps that branch to a successful
 * read with `alreadyConfirmed: true` and **no** credentials, because the plaintext
 * is not re-derivable (`credential_handoff_contract.md` § 6.2).
 *
 * @param {string} batchId
 * @param {{ acknowledgeSkipped?: boolean }} [input]
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   batch?: object|null, credentials?: object[], alreadyConfirmed?: boolean,
 *   failures?: number }>}
 */
export async function confirmImportBatchDAL(
  batchId,
  { acknowledgeSkipped = false } = {},
) {
  const result = await mutate(
    `${IMPORTS_PATH}/${encodeURIComponent(batchId)}/confirm`,
    "POST",
    { acknowledgeSkipped },
  );

  if (!result.success) {
    const repeat =
      result.status === 409 && result.data?.code === "IMPORT_BATCH_CONFIRMED";

    if (!repeat) return result;

    const confirmed = mapToImportConfirmDTO(result.data?.data, {
      includeCredentials: false,
    });

    if (!confirmed) return result;

    return {
      success: true,
      message:
        "This batch was already confirmed. The temporary passwords were shown once and cannot be shown again.",
      batch: confirmed.batch,
      credentials: [],
      alreadyConfirmed: true,
      failures: confirmed.failures,
    };
  }

  const confirmed = mapToImportConfirmDTO(result.data);

  if (!confirmed) {
    return { success: false, message: "The confirm result could not be read." };
  }

  return {
    success: true,
    message: "",
    batch: confirmed.batch,
    credentials: confirmed.credentials ?? [],
    alreadyConfirmed: confirmed.alreadyConfirmed,
    failures: confirmed.failures,
  };
}

/**
 * @param {string} batchId
 * @returns {Promise<{ success: boolean, message: string, status?: number,
 *   batch?: object|null }>}
 */
export async function cancelImportBatchDAL(batchId) {
  const result = await mutate(
    `${IMPORTS_PATH}/${encodeURIComponent(batchId)}/cancel`,
    "POST",
  );

  if (!result.success) return result;

  return {
    success: true,
    message: "",
    batch: mapToImportBatchDTO(result.data?.batch),
  };
}
