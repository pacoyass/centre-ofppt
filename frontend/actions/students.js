"use server";

import { revalidatePath } from "next/cache";

import { createStudentDAL, updateStudentDAL } from "@/data-access/students/dal";

/**
 * Student mutations as Server Actions (AGENTS.md Data Flow rules 1, 5 and 6).
 *
 * Signature `(prevState, formData)`, parameters read with `formData.get`,
 * minimal `{ success, message, studentId? }` returned. Nothing here calls
 * `fetch()` — the DAL owns transport (rule 3).
 *
 * The limits below mirror `backend/src/modules/academics/schemas/student.schemas.js`
 * and are duplicated on purpose: the form declares them as HTML attributes so a
 * teacher sees the problem before submitting, these copies cover a direct POST
 * to the action, and the backend stays authoritative — any rule it rejects is
 * returned verbatim.
 */

const MAX_FIRST_NAME = 100;
const MAX_LAST_NAME = 100;
const MAX_EMAIL = 254;
const MAX_NOTES = 2000;

const LIST_PATH = "/teacher/classes";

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
 * @param {string} classId
 * @param {string} [studentId]
 */
function revalidateStudent(classId, studentId) {
  if (classId) revalidatePath(`${LIST_PATH}/${classId}`);
  if (studentId) revalidatePath(`/teacher/students/${studentId}`);
}

/**
 * Validates the pair of name fields shared by create and update.
 *
 * @param {{ firstName?: string, lastName?: string }} fields
 * @returns {{ success: false, message: string }|null}
 */
function validateNames({ firstName, lastName }) {
  if (firstName !== undefined) {
    if (!firstName)
      return { success: false, message: "A first name is required." };
    if (firstName.length > MAX_FIRST_NAME) {
      return {
        success: false,
        message: `A first name cannot exceed ${MAX_FIRST_NAME} characters.`,
      };
    }
  }

  if (lastName !== undefined) {
    if (!lastName)
      return { success: false, message: "A last name is required." };
    if (lastName.length > MAX_LAST_NAME) {
      return {
        success: false,
        message: `A last name cannot exceed ${MAX_LAST_NAME} characters.`,
      };
    }
  }

  return null;
}

/**
 * Creates a student and enrolls them in one owned class (BR-2.14).
 *
 * The backend generates `studentNumber`; no field for it is read here, so a
 * client-supplied value can never enter the request (BR-2.12 **[C]**).
 *
 * @param {object|null} _prevState unused; required by `useActionState`
 * @param {FormData} formData
 */
export async function createStudent(_prevState, formData) {
  // The form speaks the UI's language (`classId`, the name every other hidden
  // identifier in this app uses); the API calls the same value `classGroupId`.
  // Translating here keeps one vocabulary per layer instead of leaking the
  // backend's column name into the markup.
  const classId = readText(formData, "classId");
  const firstName = readText(formData, "firstName");
  const lastName = readText(formData, "lastName");
  const email = readText(formData, "email");

  if (!classId) {
    return {
      success: false,
      message: "A class is required to enroll a student.",
    };
  }

  const invalid = validateNames({ firstName, lastName });
  if (invalid) return invalid;

  if (email) {
    if (email.length > MAX_EMAIL) {
      return {
        success: false,
        message: `An email cannot exceed ${MAX_EMAIL} characters.`,
      };
    }

    // Shape only: the backend owns the authority on what an acceptable address
    // is, and duplicating its full rule here would drift.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { success: false, message: "That email address is not valid." };
    }
  }

  const result = await createStudentDAL({
    firstName,
    lastName,
    // An empty optional field is omitted rather than sent as "", so the backend
    // generates its placeholder address instead of rejecting a blank value.
    ...(email ? { email } : {}),
    classGroupId: classId,
  });

  if (!result.success) return result;

  revalidateStudent(classId, result.studentId);

  return {
    success: true,
    message: result.message,
    studentId: result.studentId,
    // One-time handoff, straight from the creation response. `null` when the
    // backend delivered the credential by email. The form opens its dialog only
    // when this is set, and drops it as soon as that dialog closes — there is no
    // second way to obtain the same value, by design (BR-3.25 / BR-3.25a).
    credential: result.credential ?? null,
  };
}

/**
 * Corrects an owned profile. Only the three contract fields are forwarded; an
 * empty optional field is omitted so "not provided" and "cleared" stay distinct.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function updateStudent(_prevState, formData) {
  const studentId = readText(formData, "studentId");
  const classId = readText(formData, "classId");

  if (!studentId) {
    return { success: false, message: "A student identifier is required." };
  }

  const firstName = readText(formData, "firstName");
  const lastName = readText(formData, "lastName");
  const notes = readText(formData, "notes");

  const invalid = validateNames({ firstName, lastName });
  if (invalid) return invalid;

  if (notes.length > MAX_NOTES) {
    return {
      success: false,
      message: `Notes cannot exceed ${MAX_NOTES} characters.`,
    };
  }

  // At least one field: the backend rejects an empty body, and discovering that
  // from the server would cost a round trip for a client-side mistake.
  if (!firstName && !lastName && !notes) {
    return {
      success: false,
      message: "Change at least one field before saving.",
    };
  }

  const result = await updateStudentDAL(studentId, {
    ...(firstName ? { firstName } : {}),
    ...(lastName ? { lastName } : {}),
    notes,
  });

  if (!result.success) return result;

  revalidateStudent(classId, studentId);

  return {
    success: true,
    message: result.message,
    studentId: result.studentId ?? studentId,
  };
}
