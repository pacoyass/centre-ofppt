import { z } from 'zod';
import { classIdParams } from './class.schemas.js';

/**
 * Enrollment validation — `api_contracts.md` § 3, BR-2.2 / BR-2.3 / BR-2.9 / BR-2.14.
 *
 * Two endpoints share this file because they share one subject:
 *
 * - `POST /api/classes/:classId/enrollments` — `createEnrollmentSchema`.
 * - `PATCH /api/enrollments/:enrollmentId` — `updateEnrollmentStatusSchema`.
 *
 * ## Why both bodies are strict
 * `POST` decides everything server-side: the class comes from the
 * ownership-proven `:classId`, the acting teacher from the verified session, and
 * the new row is always `status = 'ACTIVE'`, `endedAt = null` (BR-2.2, BR-2.3).
 * `PATCH` accepts exactly the lifecycle fields the contract names — `status` and
 * an optional `reason` — and nothing else.
 *
 * A plain `z.object` would silently *strip* a client-supplied `teacherId`,
 * `endedAt` or `enrolledAt`: better than trusting it, but it still hides the
 * caller's mistake. `z.strictObject` rejects the request instead, so an attempt
 * to assert ownership or to rewrite a historical timestamp fails loudly rather
 * than being quietly ignored. `createStudentSchema` is strict for the same class
 * of reason (BR-2.12).
 */

export const ENROLLMENT_STUDENT_PROFILE_ID_MAX = 64;

/** `StudentProfile` ids are opaque strings; this endpoint is not their authority. */
const studentProfileIdSchema = z
  .string()
  .trim()
  .min(1, 'A student identifier is required')
  .max(
    ENROLLMENT_STUDENT_PROFILE_ID_MAX,
    `A student identifier must be at most ${ENROLLMENT_STUDENT_PROFILE_ID_MAX} characters`,
  );

export const createEnrollmentSchema = z.object({
  // Reused from the classes schema so the `:classId` rule has one definition.
  params: classIdParams,
  body: z.strictObject({
    studentProfileId: studentProfileIdSchema,
  }),
});

export const ENROLLMENT_ID_MAX = 64;

/** `api_contracts.md`:151 names the parameter `:enrollmentId`. */
export const enrollmentIdParams = z.object({
  enrollmentId: z
    .string()
    .trim()
    .min(1, 'An enrollment identifier is required')
    .max(
      ENROLLMENT_ID_MAX,
      `An enrollment identifier must be at most ${ENROLLMENT_ID_MAX} characters`,
    ),
});

/**
 * The three states `api_contracts.md`:152 lets a client ask for.
 *
 * This is a *target* set, not the transition graph: BR-2.3 authorises
 * `ACTIVE → WITHDRAWN`, `ACTIVE → COMPLETED` and reactivation back to `ACTIVE`.
 * Everything else — `WITHDRAWN → COMPLETED` and its mirror — is refused by the
 * service rather than being accepted here.
 */
export const ENROLLMENT_STATUS_TARGETS = ['ACTIVE', 'WITHDRAWN', 'COMPLETED'];

export const ENROLLMENT_REASON_MAX = 1000;

/**
 * `PATCH /api/enrollments/:enrollmentId` (BR-2.3).
 *
 * `reason` is optional here, unlike the grade override whose reason is mandatory
 * with a 10-character floor (`api_contracts.md`:500); the upper bound is shared
 * so a single audit row cannot grow without limit. `Enrollment` has no `reason`
 * column, so the value is recorded in the audit trail — see `task.md`.
 */
export const updateEnrollmentStatusSchema = z.object({
  params: enrollmentIdParams,
  body: z.strictObject({
    status: z.enum(ENROLLMENT_STATUS_TARGETS),
    reason: z
      .string()
      .trim()
      .min(1, 'A reason must not be empty')
      .max(
        ENROLLMENT_REASON_MAX,
        `A reason must be at most ${ENROLLMENT_REASON_MAX} characters`,
      )
      .optional(),
  }),
});
