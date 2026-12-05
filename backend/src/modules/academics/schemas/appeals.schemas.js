import { z } from 'zod';

/**
 * Appeal validation — `api_contracts.md` § 8.
 *
 * The body shapes are strict, like every other academic write: a client cannot
 * send `studentProfileId`, `status`, `decidedByUserId` or an `appealId` and
 * expect it to be honoured. Identity comes from the session and the state machine
 * is the service's.
 *
 * The lengths mirror BR-8.5 (student message 20–4 000) and BR-8.10 (decision
 * message ≤ 4 000). They are enforced here for a fast, field-level `400` and
 * again in the service, which is the authority.
 */

const IDENTIFIER_MAX = 64;

const identifier = (label) =>
  z.string().min(1, `${label} is required`).max(IDENTIFIER_MAX);

export const createAppealSchema = z.object({
  body: z.strictObject({
    attemptId: identifier('An attempt identifier is required'),
    scope: z.enum(['QUESTION', 'OVERALL']),
    // Required for QUESTION, forbidden for OVERALL — the cross-field rule lives
    // in the service, where it can name the offending field.
    answerId: z.string().min(1).max(IDENTIFIER_MAX).optional(),
    message: z.string().trim().min(20).max(4000),
  }),
});

export const listAppealsSchema = z.object({
  query: z
    .object({
      status: z
        .enum([
          'SUBMITTED',
          'UNDER_REVIEW',
          'ACCEPTED',
          'REJECTED',
          'WITHDRAWN',
          'CLOSED',
        ])
        .optional(),
      scope: z.enum(['QUESTION', 'OVERALL']).optional(),
      assessmentId: identifier('An assessment identifier').optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).optional(),
    })
    .optional(),
});

export const appealParamsSchema = z.object({
  params: z.object({
    appealId: identifier('An appeal identifier is required'),
  }),
});

export const decideAppealSchema = z.object({
  params: z.object({
    appealId: identifier('An appeal identifier is required'),
  }),
  body: z.strictObject({
    status: z.enum(['ACCEPTED', 'REJECTED']),
    decisionMessage: z.string().trim().min(1).max(4000),
    adjustments: z
      .array(
        z.strictObject({
          answerId: identifier('An answer identifier is required'),
          awardedPoints: z.union([z.string(), z.number()]),
          reason: z.string().trim().max(1000).optional(),
        }),
      )
      .max(50)
      .optional(),
  }),
});

/**
 * `POST /api/appeals/:appealId/messages`.
 *
 * **1–4 000 characters**, the owner-decided bound for a reply. `body` is trimmed
 * before the length check so a whitespace-only message is empty rather than
 * one character, and the same rule is enforced again in the service, which is
 * the authority. `visibility` is optional and defaults to the student-visible
 * value; whether *this caller* may ask for `INTERNAL` is decided from the session
 * in the service, never here.
 *
 * `authorSide` is deliberately absent: it comes from the session, so a body that
 * named it would be refused by `strictObject`.
 */
export const appealMessageSchema = z.object({
  params: z.object({
    appealId: identifier('An appeal identifier is required'),
  }),
  body: z.strictObject({
    body: z.string().trim().min(1).max(4000),
    visibility: z.enum(['STUDENT_VISIBLE', 'INTERNAL']).optional(),
  }),
});

/**
 * `POST /api/appeals/:appealId/withdraw`.
 *
 * No body: the appeal is identified by the path and the student by the session.
 */
export const withdrawAppealSchema = z.object({
  params: z.object({
    appealId: identifier('An appeal identifier is required'),
  }),
});
