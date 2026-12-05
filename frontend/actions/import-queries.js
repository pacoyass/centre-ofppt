/**
 * Import read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so a read never crosses the Server Action
 * boundary (same reason as `actions/class-queries.js`).
 */

import {
  getImportBatchDAL,
  listImportRowsDAL,
} from "@/data-access/imports/dal";

/**
 * @param {string} batchId
 * @returns {Promise<{ state: string, batch?: object|null, message?: string }>}
 */
export async function fetchImportBatch(batchId) {
  return getImportBatchDAL(batchId);
}

/**
 * @param {string} batchId
 * @param {{ resolution?: string, duplicateKind?: string, page?: number,
 *   limit?: number }} [filters]
 * @returns {Promise<{ state: string, rows?: object, message?: string }>}
 */
export async function fetchImportRows(batchId, filters) {
  return listImportRowsDAL(batchId, filters);
}
