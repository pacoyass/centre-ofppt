"use server";

import { revalidatePath } from "next/cache";

import {
  ENROLLMENT_STATUSES,
  enrollStudentDAL,
  updateEnrollmentStatusDAL,
} from "@/data-access/enrollments/dal";

/**
 * Enrollment mutations as Server Actions (AGENTS.md Data Flow rules 1, 5, 6).
 *
 * `enrollStudent` adds an **existing** profile to a class — it never creates an
 * account (that is `createStudent` in `actions/students.js`). `updateEnrollmentStatus`
 * drives the BR-2.3 transitions.
 *
 * The legal transition graph lives in the backend service. This module refuses
 * only what it can prove is wrong without it — an unknown target state, a
 * missing identifier — and forwards every other refusal verbatim, so an illegal
 * move answers the backend's real message rather than a guess.
 */

const LIST_PATH = "/teacher/classes";
const MAX_REASON = 1000;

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
 * Enrolls an existing student profile in a class.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function enrollStudent(_prevState, formData) {
  const classId = readText(formData, "classId");
  const studentProfileId = readText(formData, "studentProfileId");

  if (!classId) {
    return { success: false, message: "A class identifier is required." };
  }

  if (!studentProfileId) {
    return {
      success: false,
      message: "Paste the identifier of a student to enroll.",
    };
  }

  const result = await enrollStudentDAL(classId, studentProfileId);

  if (!result.success) return result;

  revalidatePath(`${LIST_PATH}/${classId}`);

  return {
    success: true,
    message: result.message,
    enrollmentId: result.enrollmentId,
  };
}

/**
 * Withdraws, completes or reactivates an enrollment (BR-2.3).
 *
 * `classId` travels as a hidden field for revalidation only; it is never sent to
 * the backend, which addresses the enrollment by its own id and proves
 * ownership along `Enrollment → ClassGroup.teacherId`.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function updateEnrollmentStatus(_prevState, formData) {
  const enrollmentId = readText(formData, "enrollmentId");
  const classId = readText(formData, "classId");
  const status = readText(formData, "status");
  const reason = readText(formData, "reason");

  if (!enrollmentId) {
    return { success: false, message: "An enrollment identifier is required." };
  }

  if (!ENROLLMENT_STATUSES.includes(status)) {
    return { success: false, message: "Choose a valid enrollment status." };
  }

  if (reason.length > MAX_REASON) {
    return {
      success: false,
      message: `A reason cannot exceed ${MAX_REASON} characters.`,
    };
  }

  const result = await updateEnrollmentStatusDAL(enrollmentId, {
    status,
    ...(reason ? { reason } : {}),
  });

  if (!result.success) return result;

  if (classId) revalidatePath(`${LIST_PATH}/${classId}`);

  return {
    success: true,
    message: result.message,
    enrollmentId: result.enrollmentId ?? enrollmentId,
  };
}
