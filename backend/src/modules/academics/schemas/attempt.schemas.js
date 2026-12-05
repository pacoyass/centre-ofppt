import { z } from 'zod';

/**
 * Attempt validation schemas — `api_contracts.md` § 6 (Student-side assessment
 * discovery and attempts).
 *
 * ## Why the body is strict, and the outer object is not
 *
 * `createAttemptSchema.body` is a `z.strictObject`, so every field the server
 * owns — `studentProfileId`, `enrollmentId`, `attemptNumber`, `startedAt`,
 * `expiresAt`, `revision`, `status` — is **rejected** with the uniform `400`
 * rather than silently stripped. That is the same reasoning
 * `createStudentSchema` records for `studentNumber` (BR-2.12 **[C]** /
 * `api_contracts.md`:162), and it matters more here: an attempt's identity,
 * its owner and its clock are decided by the service from the verified session,
 * and a body that appears to set them should fail loudly instead of looking
 * accepted.
 *
 * The **outer** object is a plain `z.object` on purpose. `validate()` always
 * parses one object assembled as `{ body, query, params }`
 * (`core/middlewares/validate.middleware.js` L70-74), so a strict outer would
 * report `query` as an unrecognized key on a route that declares no query
 * schema. `createStudentSchema` and `createQuestionSchema` use the same split.
 *
 * Nothing here decides identity or availability: `assessmentVersionId` only has
 * to be a plausible identifier, and `AttemptService` resolves the version, the
 * enrollment and the availability rules before any write.
 */

/**
 * Bounds for the identifier fields.
 *
 * `Attempt.id` and `AssessmentVersion.id` are uuids; the bound only keeps an
 * oversized segment out, mirroring `STUDENT_PROFILE_ID_MAX`.
 */
export const ATTEMPT_ID_MAX = 64;
export const ASSESSMENT_VERSION_ID_MAX = 64;

/**
 * `POST /api/attempts`.
 *
 * One field, and only one. BR-5.1 makes starting idempotent, BR-5.2 makes the
 * clock server-authoritative and BR-5.4 pins the enrollment at start, so
 * everything else in the resulting row is derived — not accepted.
 *
 * Trimmed like `classGroupIdSchema`: an id padded by a stray newline is a
 * client formatting slip, not a different identifier.
 */
export const createAttemptSchema = z.object({
  body: z.strictObject({
    assessmentVersionId: z
      .string()
      .trim()
      .min(1, 'An assessment version is required')
      .max(ASSESSMENT_VERSION_ID_MAX),
  }),
});

/**
 * The `:attemptId` path parameter.
 *
 * Deliberately *not* a `z.string().uuid()`, exactly like `studentProfileIdParams`
 * and `classIdParams`: a malformed identifier that passes this bound has to
 * reach the ownership guard so that "not a plausible id" and "not your attempt"
 * are the same non-disclosing `404`. A uuid check would answer `400` for the
 * first case and `404` for the second, which tells a prober whether a shape was
 * ever valid.
 *
 * No `.trim()` here, matching `classIdParams`: a path segment is taken as given
 * and either matches a row or does not.
 */
export const attemptParamsSchema = z.object({
  params: z.object({
    attemptId: z
      .string()
      .min(1, 'An attempt identifier is required')
      .max(ATTEMPT_ID_MAX),
  }),
});

/**
 * `POST /api/attempts/:attemptId/submit`.
 *
 * The body is optional (`api_contracts.md` L939 documents `{ "confirm": true }`)
 * and **strict**: every field a submission could be tempted to carry is refused
 * with the uniform `400` rather than silently dropped. That is the point of this
 * schema — `score`, `points`, `awardedPoints`, `answers`, `studentProfileId` or a
 * status all answer `VALIDATION_FAILED`, so BR-6.6 ("no client-supplied points")
 * holds at the edge as well as inside the engine, and no request can appear to
 * submit a mark.
 *
 * `confirm` is accepted because the contract documents it. Nothing in
 * `business_rules.md` attaches a behaviour to the field, so it is validated and
 * then ignored: refusing `confirm: false`, or treating it as an acceptance step,
 * would be a rule invented at the edge. Recorded in `task.md` as open.
 */
export const submitAttemptSchema = z.object({
  body: z
    .strictObject({
      confirm: z.boolean().optional(),
    })
    .optional(),
});
