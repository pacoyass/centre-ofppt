import { cache } from "react";
import "server-only";

import { apiRequest } from "@/data-access/api-client";
import { verifySession } from "@/data-access/auth/dal";
import { mutateRequest } from "@/data-access/request";
import {
  mapToPacketTracerStateDTO,
  mapToPacketTracerTemplateListDTO,
} from "./dto";

/**
 * Packet Tracer DAL — the only module that talks to `/api/packet-tracer` and to
 * the practical section of `/api/assessments`.
 *
 * ## Why the version id is in the path
 *
 * The backend mounts these routes under
 * `/assessments/:assessmentId/versions/:versionId/packet-tracer`, so the version
 * is named explicitly rather than implied by "the current one". That is the same
 * choice the assessments module makes: a test result belongs to the version that
 * was tested, and a route that guessed would eventually record a result against
 * the wrong one.
 *
 * ## Why nothing here computes `publishable`
 *
 * The backend answers it, from the run's status, the hash it validated and the
 * artifact's presence on disk. A client that recomputed it would be a second
 * implementation of the gate, and the two would disagree exactly when it matters.
 */

const PACKET_TRACER_PATH = "/packet-tracer";

/** Result kinds a read can produce, matching the assessments DAL. */
export const PACKET_TRACER_READ_STATE = Object.freeze({
  OK: "ok",
  UNAUTHENTICATED: "unauthenticated",
  NOT_FOUND: "not-found",
  ERROR: "error",
});

/**
 * `/assessments/:assessmentId/versions/:versionId/packet-tracer`
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {string}
 */
const statePath = (assessmentId, versionId) =>
  `/assessments/${encodeURIComponent(assessmentId)}/versions/${encodeURIComponent(versionId)}/packet-tracer`;

/**
 * The templates a teacher may choose from.
 *
 * @returns {Promise<{ state: string, templates: object[], message?: string }>}
 */
export const getPacketTracerTemplatesDAL = cache(async () => {
  const session = await verifySession();

  if (!session.isAuth || !session.accessToken) {
    return {
      state: PACKET_TRACER_READ_STATE.UNAUTHENTICATED,
      templates: [],
    };
  }

  const result = await apiRequest(`${PACKET_TRACER_PATH}/templates`, {
    accessToken: session.accessToken,
  });

  if (!result.ok) {
    return {
      state: PACKET_TRACER_READ_STATE.ERROR,
      templates: [],
      message: result.message,
    };
  }

  return {
    state: PACKET_TRACER_READ_STATE.OK,
    templates: mapToPacketTracerTemplateListDTO(result.data?.templates),
  };
});

/**
 * The state of one version's practical part.
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<{ state: string, packetTracer: object|null, message?: string }>}
 */
export const getPacketTracerStateDAL = cache(
  async (assessmentId, versionId) => {
    const session = await verifySession();

    if (!session.isAuth || !session.accessToken) {
      return {
        state: PACKET_TRACER_READ_STATE.UNAUTHENTICATED,
        packetTracer: null,
      };
    }

    if (!assessmentId || !versionId) {
      return { state: PACKET_TRACER_READ_STATE.NOT_FOUND, packetTracer: null };
    }

    const result = await apiRequest(statePath(assessmentId, versionId), {
      accessToken: session.accessToken,
    });

    if (!result.ok) {
      // Another teacher's version answers 404, exactly like a missing one.
      return {
        state:
          result.status === 404
            ? PACKET_TRACER_READ_STATE.NOT_FOUND
            : PACKET_TRACER_READ_STATE.ERROR,
        packetTracer: null,
        message: result.message,
      };
    }

    const record = mapToPacketTracerStateDTO(result.data);

    if (!record) {
      return {
        state: PACKET_TRACER_READ_STATE.ERROR,
        packetTracer: null,
        message: "The practical section could not be read.",
      };
    }

    return { state: PACKET_TRACER_READ_STATE.OK, packetTracer: record };
  },
);

/**
 * Sets or clears the template and the specification.
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @param {{ templateId?: string|null, spec?: object|null }} input
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
export async function updatePacketTracerDAL(assessmentId, versionId, input) {
  const result = await mutateRequest(
    statePath(assessmentId, versionId),
    "PATCH",
    input,
  );

  if (!result.success) return result;

  return { success: true, message: "Practical section saved." };
}

/**
 * Queues one validation run.
 *
 * The backend answers `202`: the work was accepted, not completed. Nothing here
 * waits for a verdict — the panel polls the read above, because a Packet Tracer
 * build takes tens of seconds and a request that blocked on it would be a request
 * that times out.
 *
 * @param {string} assessmentId
 * @param {string} versionId
 * @returns {Promise<{ success: boolean, message: string, status?: number }>}
 */
export async function startPacketTracerTestDAL(assessmentId, versionId) {
  const result = await mutateRequest(
    `${statePath(assessmentId, versionId)}/test`,
    "POST",
    {},
  );

  if (!result.success) return result;

  return {
    success: true,
    message: "Test started. This can take a minute.",
  };
}
