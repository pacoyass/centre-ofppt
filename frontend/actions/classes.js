"use server";

import { revalidatePath } from "next/cache";

import {
  archiveClassDAL,
  createClassDAL,
  restoreClassDAL,
  updateClassDAL,
} from "@/data-access/classes/dal";

/**
 * Class mutations as Server Actions (AGENTS.md Data Flow rule 1 and rule 6).
 *
 * Each action is written for `useActionState`: signature `(prevState, formData)`,
 * parameters read with `formData.get`, return value a minimal
 * `{ success, message, classId? }`. No full record is ever returned (rule 5) and
 * nothing here calls `fetch()` — the DAL owns transport (rule 3).
 *
 * The validations below are duplicated on purpose. The form also enforces them
 * through HTML attributes so a teacher sees the problem before submitting; these
 * copies exist because an action is reachable by direct POST, and a message from
 * the server beats a stack trace. The backend stays authoritative: any rule it
 * rejects is returned verbatim to the UI.
 */

const LIST_PATH = "/teacher/classes";

const MAX_NAME = 120;
const MAX_CODE = 32;
const MAX_DESCRIPTION = 2000;
const CODE_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * Reads a trimmed string field.
 *
 * @param {FormData} formData
 * @param {string} key
 * @returns {string}
 */
function readText(formData, key) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Revalidates the list and, when known, the affected detail route so a teacher
 * does not land on a stale page after a successful mutation.
 *
 * @param {string} [classId]
 */
function revalidateClass(classId) {
  revalidatePath(LIST_PATH);
  if (classId) revalidatePath(`${LIST_PATH}/${classId}`);
}

/**
 * Shared field validation for create and update.
 *
 * @param {{ name: string, code: string, description: string }} fields
 * @returns {{ success: false, message: string }|null} a failure, or `null`
 */
function validateFields({ name, code, description }) {
  if (!name) {
    return { success: false, message: "A class name is required." };
  }

  if (name.length > MAX_NAME) {
    return {
      success: false,
      message: `A class name cannot exceed ${MAX_NAME} characters.`,
    };
  }

  if (code && code.length > MAX_CODE) {
    return {
      success: false,
      message: `A class code cannot exceed ${MAX_CODE} characters.`,
    };
  }

  if (code && !CODE_PATTERN.test(code)) {
    return {
      success: false,
      message:
        "A class code may only contain letters, digits, dot, underscore and hyphen.",
    };
  }

  if (description.length > MAX_DESCRIPTION) {
    return {
      success: false,
      message: `A description cannot exceed ${MAX_DESCRIPTION} characters.`,
    };
  }

  return null;
}

/**
 * Creates a class.
 *
 * @param {object|null} _prevState unused; required by `useActionState`
 * @param {FormData} formData
 */
export async function createClass(_prevState, formData) {
  const fields = {
    name: readText(formData, "name"),
    code: readText(formData, "code"),
    description: readText(formData, "description"),
  };

  const invalid = validateFields(fields);
  if (invalid) return invalid;

  const result = await createClassDAL(fields);

  if (!result.success) return result;

  revalidateClass(result.classId);

  return {
    success: true,
    message: result.message,
    classId: result.classId,
  };
}

/**
 * Updates an existing class. The identifier travels as a hidden form field so
 * the action keeps the `(prevState, formData)` shape.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function updateClass(_prevState, formData) {
  const classId = readText(formData, "classId");

  if (!classId) {
    return { success: false, message: "A class identifier is required." };
  }

  const fields = {
    name: readText(formData, "name"),
    code: readText(formData, "code"),
    description: readText(formData, "description"),
  };

  const invalid = validateFields(fields);
  if (invalid) return invalid;

  const result = await updateClassDAL(classId, fields);

  if (!result.success) return result;

  revalidateClass(classId);

  return {
    success: true,
    message: result.message,
    classId,
  };
}

/**
 * Archives a class (BR-1.5). Reversible: see {@link restoreClass}.
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function archiveClass(_prevState, formData) {
  const classId = readText(formData, "classId");

  if (!classId) {
    return { success: false, message: "A class identifier is required." };
  }

  const result = await archiveClassDAL(classId);

  if (!result.success) return result;

  revalidateClass(classId);

  return { success: true, message: result.message, classId };
}

/**
 * Restores an archived class (BR-1.7).
 *
 * @param {object|null} _prevState
 * @param {FormData} formData
 */
export async function restoreClass(_prevState, formData) {
  const classId = readText(formData, "classId");

  if (!classId) {
    return { success: false, message: "A class identifier is required." };
  }

  const result = await restoreClassDAL(classId);

  if (!result.success) return result;

  revalidateClass(classId);

  return { success: true, message: result.message, classId };
}
