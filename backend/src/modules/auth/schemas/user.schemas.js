import { z } from 'zod';

// Stored avatarUrl must be either the backend-generated /uploads path or an
// http(s) URL. z.string().url() alone admitted javascript:/data:/ftp: URLs,
// which the frontend renders as <img src> and the profile DTO echoes back.
const avatarUrlSchema = z
  .union([
    z.string().regex(/^\/uploads\/[A-Za-z0-9._-]+$/),
    z
      .string()
      .url()
      .regex(/^https?:\/\//),
  ])
  .optional()
  .nullable();

export const updateProfileSchema = z.object({
  body: z
    .object({
      name: z.string().min(1).max(100).optional(),
      // bio/location/website have no product-defined length limits: DB columns
      // are unbounded TEXT, the frontend sends plain strings, and payload size
      // is bounded by the 1mb JSON body limit. Mirror the DB contract only.
      bio: z.string().optional().nullable(),
      location: z.string().optional().nullable(),
      website: z
        .union([z.literal(''), z.string().url()])
        .optional()
        .nullable(),
      avatarUrl: avatarUrlSchema,
    })
    .refine((data) => Object.keys(data).length > 0, {
      message: 'At least one field must be provided',
    }),
});

export const linkAccountSchema = z.object({
  body: z.object({
    provider: z.enum(['google'], {
      errorMap: () => ({ message: 'Provider must be google' }),
    }),
    token: z.string().min(1, 'Provider token is required'),
    nonce: z
      .string()
      .regex(/^[a-f0-9]{32,}$/, 'A valid OAuth nonce is required'),
  }),
});

export const unlinkAccountSchema = z.object({
  params: z.object({
    provider: z.enum(['google'], {
      errorMap: () => ({ message: 'Provider must be google' }),
    }),
  }),
});

export const updateEmailPreferencesSchema = z.object({
  body: z.object({
    emailPreferences: z
      .object({
        new_login: z.boolean().optional(),
        mfa_changes: z.boolean().optional(),
        mfa_reminder: z.boolean().optional(),
        account_status: z.boolean().optional(),
        security_alerts: z.boolean().optional(),
        team_invitations: z.boolean().optional(),
      })
      .default({}),
  }),
});

export const deleteAccountSchema = z.object({
  body: z.object({
    password: z.string().min(1, 'Password is required to delete account'),
    confirmation: z.literal('DELETE', {
      errorMap: () => ({ message: 'Must type DELETE to confirm' }),
    }),
  }),
});
