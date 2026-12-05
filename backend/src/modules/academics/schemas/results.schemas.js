import { z } from 'zod';

/**
 * Result validation — `api_contracts.md` § 7.
 *
 * Query and params only: every route here is a read except publication, which
 * takes **no body** by contract (`POST …/publish-results` publishes what is
 * stored). Nothing a client sends can name a teacher, a student or a score.
 *
 * Identifiers are bounded but not uuid-checked, matching every other academic
 * route: a malformed id has to reach the service so "not yours" and "does not
 * exist" stay one answer.
 */

const IDENTIFIER_MAX = 64;

/** Statuses `GET /submissions` may filter on — the `AttemptStatus` enum. */
const ATTEMPT_STATUSES = [
  'IN_PROGRESS',
  'SUBMITTED',
  'GRADED',
  'EXPIRED',
  'VOID',
];

const identifier = (label) =>
  z.string().min(1, `${label} is required`).max(IDENTIFIER_MAX);

/** Pagination shared by both list reads. */
const page = z.coerce.number().int().min(1).optional();
const limit = z.coerce.number().int().min(1).max(100).optional();

export const listSubmissionsSchema = z.object({
  params: z.object({
    assessmentId: identifier('An assessment identifier is required'),
  }),
  query: z
    .object({
      status: z.enum(ATTEMPT_STATUSES).optional(),
      classGroupId: identifier('A class identifier').optional(),
      search: z.string().trim().max(120).optional(),
      page,
      limit,
    })
    .optional(),
});

export const submissionParamsSchema = z.object({
  params: z.object({
    assessmentId: identifier('An assessment identifier is required'),
    attemptId: identifier('An attempt identifier is required'),
  }),
});

export const publishResultsParamsSchema = z.object({
  params: z.object({
    assessmentId: identifier('An assessment identifier is required'),
    versionId: identifier('A version identifier is required'),
  }),
});

export const listResultsSchema = z.object({
  query: z
    .object({
      page,
      limit,
    })
    .optional(),
});

export const resultParamsSchema = z.object({
  params: z.object({
    attemptId: identifier('An attempt identifier is required'),
  }),
});
