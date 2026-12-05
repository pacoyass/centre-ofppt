import { z } from 'zod';

/**
 * Student assessment schemas — `api_contracts.md` § 6 L881-896.
 *
 * Only the path parameter needs validating: neither read takes a body or a
 * query, and the owner is never a request field (BR-0.2) — the service takes it
 * from the verified session.
 *
 * `versionId` is bounded but **not** checked as a uuid, exactly like
 * `attemptParamsSchema`: a malformed identifier has to reach the service so
 * "not a plausible id" and "not yours" stay the same non-disclosing answer
 * rather than a `400` that tells a prober the shape was wrong.
 */

/** Same bound as `ATTEMPT_ID_MAX`; `AssessmentVersion.id` is a uuid. */
export const ASSESSMENT_VERSION_ID_MAX = 64;

export const studentAssessmentParamsSchema = z.object({
  params: z.object({
    versionId: z
      .string()
      .min(1, 'An assessment version identifier is required')
      .max(ASSESSMENT_VERSION_ID_MAX),
  }),
});
