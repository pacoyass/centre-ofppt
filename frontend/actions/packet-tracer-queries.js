/**
 * Packet Tracer read-only queries.
 * This file has NO "use server" directive.
 * Server Components import from here so the initial render is not a Server Action
 * call (same reason as `actions/assessment-queries.js`). The panel's *polling*
 * read is an action, because a Client Component cannot import from here.
 */

import {
  getPacketTracerStateDAL,
  getPacketTracerTemplatesDAL,
} from "@/data-access/packet-tracer/dal";

/**
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<{ state: string, packetTracer: object|null, message?: string }>}
 */
export async function fetchPacketTracerState(assessmentId, versionId) {
  return getPacketTracerStateDAL(assessmentId, versionId);
}

/**
 * @returns {Promise<{ state: string, templates: object[], message?: string }>}
 */
export async function fetchPacketTracerTemplates() {
  return getPacketTracerTemplatesDAL();
}
