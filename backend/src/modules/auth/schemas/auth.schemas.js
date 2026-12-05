import { z } from 'zod';

// OWASP-compliant password validation.
//
// Exported so the mandatory student-setup flow enforces exactly the same policy
// as registration and reset — a second, slightly different rule set is how
// "minimum 12 characters" quietly becomes 8 on one path only.
export const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one digit')
  .regex(
    /[@$!%*?&#^()_\-+=[\]{}|\\:";'<>,./~`]/,
    'Password must contain at least one special character (@$!%*?&#^()_-+=[]{}|\\:";\'<>,./~`)',
  );
export const loginSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
    password: z.string().min(1, 'Password is required'),
    rememberMe: z.boolean().optional(),
    fingerprint: z.string().max(255).optional(),
    // Which sign-in surface the request came from. It only ever *narrows* what
    // the request may do: `student` additionally requires a student account, and
    // omitting it keeps the historical behaviour that any role may sign in here.
    space: z.enum(['student', 'teacher']).optional(),
  }),
});

const nonceSchema = z
  .string()
  .min(16, 'nonce must be at least 16 characters')
  .regex(/^[a-f0-9]+$/, 'nonce must be hex-encoded');

export const googleLoginSchema = z.object({
  body: z.object({
    idToken: z.string().min(1, 'Google ID Token is required'),
    nonce: nonceSchema,
  }),
});

export const forgotPasswordSchema = z.object({
  body: z.object({
    email: z.string().email('Valid email is required'),
  }),
});

export const resetPasswordSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'Reset token is required'),
    password: passwordSchema,
  }),
});

export const verifyEmailSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'Verification token is required'),
  }),
});

export const checkBreachSchema = z.object({
  body: z.object({
    password: z.string().min(1, 'Password is required'),
  }),
});

export const refreshTokenSchema = z.object({
  body: z.object({
    refreshToken: z.string().optional(),
    // 'rotate' (default) or 'access_only' — see AuthController.refresh
    mode: z.enum(['rotate', 'access_only']).optional(),
  }),
});

export const completeMfaSchema = z.object({
  body: z
    .object({
      userId: z.string().min(1).optional(),
      // Server-issued challenge from the mfa_required login response; binds
      // the completion to a preceding successful credential check.
      mfaChallenge: z.string().min(16).max(128).optional(),
      token: z.string().min(4).max(8).optional(),
      recoveryCode: z.string().min(1).optional(),
      rememberMe: z.boolean().optional(),
      fingerprint: z.string().optional(),
    })
    .refine((data) => data.token || data.recoveryCode, {
      message: 'Either token or recoveryCode is required',
    }),
});

export const mfaRecoveryEmailSchema = z.object({
  body: z.object({
    userId: z.string().uuid('A valid user ID is required'),
  }),
});

export const mfaRecoveryVerifySchema = z.object({
  body: z.object({
    userId: z.string().uuid('A valid user ID is required'),
    token: z.string().min(1, 'Verification token is required'),
  }),
});

export const pushSubscribeSchema = z.object({
  body: z.object({
    subscription: z.object({
      endpoint: z.string().url('Valid push endpoint is required'),
      keys: z.object({
        p256dh: z.string().min(1),
        auth: z.string().min(1),
      }),
    }),
  }),
});

export const deleteDeviceSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'Device/session ID is required'),
  }),
});

export const deleteSessionSchema = z.object({
  params: z.object({
    id: z.string().min(1, 'Session ID is required'),
  }),
});

/**
 * Student first login — the temporary credential the teacher handed over.
 *
 * Distinct from `loginSchema` because the identifier is a `studentNumber`, not
 * an email, and because the outcome is a setup token rather than a session. The
 * normal `/auth/login` contract is untouched.
 */
export const studentLoginSchema = z.object({
  body: z.object({
    studentNumber: z
      .string()
      .trim()
      .min(1, 'Student number is required')
      .max(32, 'Student number is too long'),
    temporaryPassword: z.string().min(1, 'Temporary password is required'),
  }),
});

/**
 * Unsubscribing identifies the row by `endpoint` — the only identifier the
 * browser holds after `PushSubscription.unsubscribe()` — and reads it from the
 * query string, because a `DELETE` body is not forwarded reliably by every
 * proxy in front of the API.
 */
export const pushUnsubscribeSchema = z.object({
  query: z.object({
    endpoint: z.string().url('Valid push endpoint is required').max(2048),
  }),
});

/**
 * Mandatory setup completion. `email` is only required when the account has
 * none on file — the service decides that, because it depends on stored state,
 * not on the request shape.
 */
export const studentSetupSchema = z.object({
  body: z.object({
    setupToken: z.string().min(1, 'A setup token is required'),
    password: passwordSchema,
    email: z
      .union([
        z.literal(''),
        z.string().trim().toLowerCase().email('Invalid email address'),
      ])
      .optional(),
  }),
});

/**
 * Completing an invitation as a first-time invitee: the password is the only
 * thing the caller supplies. The address and the role come from the stored
 * invitation, never from the request, so they are not accepted here even if a
 * client sends them.
 *
 * `confirmation` is validated client-side only; the body carries `password`.
 */
export const completeInvitationSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'An invitation token is required'),
    password: passwordSchema,
  }),
});

/** Read-only status lookup for the acceptance page. */
export const invitationStatusSchema = z.object({
  body: z.object({
    token: z.string().min(1, 'An invitation token is required'),
  }),
});

// ── WebAuthn (passkeys) ─────────────────────────────────────────────────
//
// A WebAuthn response is an opaque payload that `@simplewebauthn/server`
// validates in depth. These schemas therefore check only the envelope and use
// `looseObject` so the unknown keys survive: `validate` replaces `req.body` with
// the parsed value, and Zod strips unknown keys by default — a plain `z.object`
// would delete the very `response` field the library needs.

const credentialEnvelope = z.looseObject({
  id: z.string().min(1, 'Credential id is required'),
});

export const passkeyRegistrationVerifySchema = z.object({
  body: credentialEnvelope,
});

export const passkeyLoginVerifySchema = z.object({
  body: z.looseObject({
    id: z.string().min(1, 'Credential id is required'),
    fingerprint: z.string().max(255).optional(),
    rememberMe: z.boolean().optional(),
  }),
});

/**
 * The login ceremony names the account whose credentials should be offered. Left
 * unvalidated, a missing email reached Prisma's `findUnique` and surfaced as 500.
 */
export const passkeyLoginOptionsSchema = z.object({
  body: z.object({
    email: z.string().email('Invalid email address'),
  }),
});
