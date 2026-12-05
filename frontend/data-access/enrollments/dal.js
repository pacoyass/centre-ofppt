import "server-only";

import { mutateRequest } from "@/data-access/request";
import { mapToEnrollmentDTO } from "./dto";

/**
 * Enrollments DAL — the only module that talks to the enrollment endpoints
 * (AGENTS.md Data Security Rules, rules 1 and 3).
 *
 * Two transports, because the routes live in two places and that is the
 * backend's address, not a choice made here:
 *
 * - `POST /api/classes/:classId/enrollments` — add an **existing** profile to
 *   another class (BR-2.7/BR-2.8). It never creates an account; creating one is
 *   `POST /api/students`.
 * - `PATCH /api/enrollments/:enrollmentId` — the BR-2.3 transitions.
 *
 * The transition graph is enforced by the backend service, not here. This
 * module offers the three states the contract documents and forwards the
 * backend's refusal verbatim, so an illegal transition surfaces as the real
 * message instead of a guess about which transitions are legal.
 */

/** The three target states `api_contracts.md`:152 allows a client to ask for. */
export const ENROLLMENT_STATUSES = Object.freeze([
  "ACTIVE",
  "WITHDRAWN",
  "COMPLETED",
]);

/**
 * Enrolls an existing student profile in an owned class.
 *
 * @param {string} classId
 * @param {string} studentProfileId
 * @returns {Promise<{ success: boolean, message: string, enrollmentId?: string,
 *   status?: number }>}
 */
export async function enrollStudentDAL(classId, studentProfileId) {
  const result = await mutateRequest(
    `/classes/${encodeURIComponent(classId)}/enrollments`,
    "POST",
    { studentProfileId },
  );

  if (!result.success) return result;

  const enrollment = mapToEnrollmentDTO(result.data?.enrollment);

  return {
    success: true,
    message: "Student enrolled in this class.",
    enrollmentId: enrollment?.id ?? undefined,
  };
}

/**
 * Withdraws, completes or reactivates an enrollment (BR-2.3).
 *
 * `reason` is optional in the contract and is recorded in the audit trail
 * because `Enrollment` has no reason column of its own.
 *
 * @param {string} enrollmentId
 * @param {{ status: string, reason?: string }} input
 * @returns {Promise<{ success: boolean, message: string, enrollmentId?: string,
 *   status?: number }>}
 */
export async function updateEnrollmentStatusDAL(enrollmentId, input) {
  const result = await mutateRequest(
    `/enrollments/${encodeURIComponent(enrollmentId)}`,
    "PATCH",
    input,
  );

  if (!result.success) return result;

  const enrollment = mapToEnrollmentDTO(result.data?.enrollment);

  return {
    success: true,
    message:
      input.status === "ACTIVE"
        ? "Student reactivated in this class."
        : input.status === "WITHDRAWN"
          ? "Student withdrawn from this class. Their history is kept."
          : "Enrollment marked complete.",
    enrollmentId: enrollment?.id ?? enrollmentId,
  };
}
