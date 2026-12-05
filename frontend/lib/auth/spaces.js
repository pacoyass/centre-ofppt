/**
 * The two sign-in spaces, as data.
 *
 * Deliberately **not** a client module. The server page reads `?space=` and has
 * to normalise it before rendering, and a named export of a `"use client"` file
 * is a client reference in the server graph — callable only as a component, not
 * as a function. Keeping the route constant, the labels and the normaliser here
 * lets the page and the switch share one definition without that trap.
 *
 * `lib/auth/` already holds the session and role helpers this sits beside.
 */

/** The canonical login route. Both spaces are selections on it. */
export const LOGIN_HREF = "/auth/login";

export const SPACE_IDS = Object.freeze(["student", "teacher"]);

export const SPACE_LABELS = Object.freeze({
  student: "Student Space",
  teacher: "Teacher Space",
});

export const SPACE_HINTS = Object.freeze({
  student:
    "First sign-in: student number and temporary password. Setup follows immediately.",
  // The email form is shared, not teacher-only: once a student has completed
  // setup they hold an email and a permanent password, and this is the form that
  // accepts them. The label stays "Teacher Space" because that is the mandated
  // name, so the hint carries the disambiguation.
  teacher:
    "Email and password — teachers, administrators, and students who finished setup.",
});

/**
 * Normalises the `?space=` value.
 *
 * Anything unrecognised falls back to the teacher space, which is the form the
 * page carried before the split. A typo in a shared link must not land a visitor
 * on a surface that renders nothing.
 *
 * @param {unknown} value
 * @returns {"student"|"teacher"}
 */
export function normalizeSpace(value) {
  return value === "student" ? "student" : "teacher";
}

/**
 * The two Student Space modes.
 *
 * A student's lifecycle has two halves and they authenticate differently: the
 * first sign-in is a student number plus a temporary password and yields a setup
 * token, while every later sign-in is an email plus the permanent password they
 * chose. Presenting one form for both was the original defect — the temporary
 * password can never satisfy the permanent-password check.
 */
export const STUDENT_MODES = Object.freeze(["setup", "password"]);

export const STUDENT_MODE_LABELS = Object.freeze({
  setup: "First-time setup",
  password: "I already have a password",
});

/**
 * Defaults to `setup`: a student who has never signed in is the visitor most
 * likely to need this page, and a settled student already knows their password
 * is the second option once it is named in front of them.
 *
 * @param {unknown} value
 * @returns {"setup"|"password"}
 */
export function normalizeStudentMode(value) {
  return value === "password" ? "password" : "setup";
}

/**
 * Where a student lands after a successful sign-in.
 *
 * `/account` is the existing `USER`-gated home — the identity centre with
 * profile, security, preferences and notifications. There is no separate student
 * dashboard in this application, and inventing one here would be a new surface
 * rather than a redirect fix.
 *
 * It is also the reason a student must not be routed by `getPostLoginUrl` inside
 * the Student Space: that helper returns `/teacher` for any account holding the
 * TEACHER role, which would drop a dual-role account into the teacher shell from
 * the student's own door.
 */
export const STUDENT_HOME = "/account";
