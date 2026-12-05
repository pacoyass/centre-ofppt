"use server";

import { revalidatePath } from "next/cache";

import {
  bulkResolveImportRowsDAL,
  cancelImportBatchDAL,
  confirmImportBatchDAL,
  createImportBatchDAL,
  updateImportRowDAL,
} from "@/data-access/imports/dal";

/**
 * Import mutations as Server Actions (AGENTS.md Data Flow rule 1 and rule 6).
 *
 * Each action is written for `useActionState`: signature `(prevState, formData)`,
 * parameters read with `formData.get`, return value a minimal
 * `{ success, message, … }`. No full record is ever returned except the two the
 * screen cannot work without: the batch after an upload, and the one-time
 * credentials after a confirm. Nothing here calls `fetch()` — the DAL owns
 * transport (rule 3).
 *
 * The checks below are duplicated on purpose. The form also enforces what it can
 * so a teacher sees the problem before submitting; these copies exist because an
 * action is reachable by direct POST. The backend stays authoritative: any rule it
 * rejects is returned verbatim.
 */

const CLASSES_PATH = "/teacher/classes";

/** Mirrors `IMPORT_MAX_FILE_BYTES` (5 MiB). A hint for the user, not a guard — the backend enforces it. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const ALLOWED_EXTENSIONS = /\.(csv|pdf)$/i;

/** Resolutions a client may set. `PENDING` is a stored default and is refused everywhere. */
const SETTABLE_RESOLUTIONS = [
  "CREATE",
  "ENROLL_EXISTING",
  "UPDATE_EXISTING",
  "SKIP",
];

/**
 * @param {FormData} formData
 * @param {string} key
 * @returns {string}
 */
function readText(formData, key) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Revalidates the import screen and the class it belongs to, so a teacher does not
 * land on a stale page after a mutation.
 *
 * @param {string} classGroupId
 */
function revalidateImport(classGroupId) {
  if (!classGroupId) return;

  revalidatePath(`${CLASSES_PATH}/${classGroupId}/import`);
  revalidatePath(`${CLASSES_PATH}/${classGroupId}`);
}

/**
 * Uploads a CSV/PDF and returns the parsed batch with its preview.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 * @returns {Promise<object>}
 */
export async function createImportBatch(_prevState, formData) {
  const classGroupId = readText(formData, "classGroupId");
  const file = formData.get("file");

  if (!classGroupId) {
    return { success: false, message: "A target class is required." };
  }

  if (!(file instanceof File) || file.size === 0) {
    return { success: false, message: "Choose a CSV or PDF file to import." };
  }

  if (!ALLOWED_EXTENSIONS.test(file.name)) {
    return {
      success: false,
      message: "Only .csv and .pdf files can be imported.",
    };
  }

  if (file.size > MAX_FILE_BYTES) {
    return {
      success: false,
      message: `The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
    };
  }

  const result = await createImportBatchDAL({ classGroupId, file });

  if (!result.success) return result;

  revalidateImport(classGroupId);

  return {
    success: true,
    message: "",
    batchId: result.batch.id,
    batch: result.batch,
    preview: result.preview,
    previewTruncated: result.previewTruncated,
  };
}

/**
 * Corrects one row. The backend re-validates it, recomputes the duplicates and
 * returns the fresh batch counters.
 *
 * Only the keys present in the form are sent, so a correction of one field cannot
 * blank the others.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 * @returns {Promise<object>}
 */
export async function updateImportRow(_prevState, formData) {
  const batchId = readText(formData, "batchId");
  const rowId = readText(formData, "rowId");
  const classGroupId = readText(formData, "classGroupId");

  if (!batchId || !rowId) {
    return { success: false, message: "The row could not be identified." };
  }

  /** @type {Record<string, string|null>} */
  const changes = {};

  for (const key of ["firstName", "lastName", "email", "studentNumber"]) {
    if (formData.has(key)) {
      // An empty input means "clear this field" for the fields that allow it — the
      // backend accepts `null` for every one of them on a corrected row.
      const value = readText(formData, key);
      changes[key] = value.length > 0 ? value : null;
    }
  }

  const resolution = readText(formData, "resolution");

  if (resolution) {
    if (!SETTABLE_RESOLUTIONS.includes(resolution)) {
      return { success: false, message: "That resolution is not allowed." };
    }

    changes.resolution = resolution;
  }

  if (Object.keys(changes).length === 0) {
    return { success: false, message: "Nothing was changed." };
  }

  const result = await updateImportRowDAL(batchId, rowId, changes);

  if (!result.success) return result;

  revalidateImport(classGroupId);

  return {
    success: true,
    message: "",
    row: result.row,
    batch: result.batch,
  };
}

/**
 * Applies one resolution to many rows.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 * @returns {Promise<object>}
 */
export async function bulkResolveImportRows(_prevState, formData) {
  const batchId = readText(formData, "batchId");
  const classGroupId = readText(formData, "classGroupId");
  const resolution = readText(formData, "resolution");
  const rowIds = formData
    .getAll("rowIds")
    .filter((id) => typeof id === "string" && id.length > 0);

  if (!batchId) {
    return { success: false, message: "The batch could not be identified." };
  }

  if (rowIds.length === 0) {
    return { success: false, message: "Select at least one row." };
  }

  if (!SETTABLE_RESOLUTIONS.includes(resolution)) {
    return { success: false, message: "That resolution is not allowed." };
  }

  const result = await bulkResolveImportRowsDAL(batchId, {
    rowIds,
    resolution,
  });

  if (!result.success) return result;

  revalidateImport(classGroupId);

  return {
    success: true,
    message: "",
    updated: result.updated,
    batch: result.batch,
  };
}

/**
 * Confirms the batch and returns the one-time credentials.
 *
 * This is the only action that returns plaintext passwords, and it returns them
 * once: a repeat confirm answers `alreadyConfirmed: true` with **no** credentials,
 * because the backend stores only the hash
 * (`credential_handoff_contract.md` § 2, § 6.2).
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 * @returns {Promise<object>}
 */
export async function confirmImportBatch(_prevState, formData) {
  const batchId = readText(formData, "batchId");
  const classGroupId = readText(formData, "classGroupId");
  const acknowledgeSkipped =
    readText(formData, "acknowledgeSkipped") === "true";

  if (!batchId) {
    return { success: false, message: "The batch could not be identified." };
  }

  const result = await confirmImportBatchDAL(batchId, { acknowledgeSkipped });

  if (!result.success) return result;

  revalidateImport(classGroupId);

  return {
    success: true,
    message: result.message,
    batch: result.batch,
    credentials: result.credentials,
    alreadyConfirmed: result.alreadyConfirmed,
    failures: result.failures,
  };
}

/**
 * Cancels the batch and deletes its staging file.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 * @returns {Promise<object>}
 */
export async function cancelImportBatch(_prevState, formData) {
  const batchId = readText(formData, "batchId");
  const classGroupId = readText(formData, "classGroupId");

  if (!batchId) {
    return { success: false, message: "The batch could not be identified." };
  }

  const result = await cancelImportBatchDAL(batchId);

  if (!result.success) return result;

  revalidateImport(classGroupId);

  return {
    success: true,
    message: "The import was cancelled.",
    batch: result.batch,
  };
}
