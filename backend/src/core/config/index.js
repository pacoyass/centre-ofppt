import os from 'node:os';
import path from 'node:path';

import dotenv from 'dotenv';
import { z } from 'zod';
import { resolveAdapterApiUrl } from './adapter-api-url.js';
import { resolvePublicAppUrl } from './public-url.js';
import { resolveRateLimitKeySecret } from './rate-limit-key-secret.js';

dotenv.config();

const booleanEnv = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();

const envSchema = z.object({
  PORT: z.string().default('5000'),
  TRUST_PROXY: z.string().default('false'),
  DATABASE_URL: z.string(),
  // Token lifetimes for the PASETO v4 implementation. NOTE: there is no JWT
  // anywhere in this app — these used to be misnamed JWT_*_EXPIRES_IN vars.
  // `TOKEN_ACCESS_TTL` defaults to the owner-approved `T1` value (10 minutes,
  // DEC-6 `O-1`). An explicit `.env` value still wins, so the default only
  // applies when the variable is absent.
  TOKEN_ACCESS_TTL: z.string().default('10m'),
  TOKEN_REFRESH_TTL: z.string().default('7d'),
  PASETO_PRIVATE_KEY: z.string().describe('PASETO v4 Private Key (PEM format)'),
  PASETO_PUBLIC_KEY: z.string().describe('PASETO v4 Public Key (PEM format)'),
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000,http://localhost:3001'),
  AUTH_PEPPER: z
    .string()
    .min(32, 'AUTH_PEPPER must be at least 32 characters long'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SMTP_HOST: z.string().describe('SMTP Server Host').default('smtp.gmail.com'),
  SMTP_PORT: z.string().describe('SMTP Server Port').default('587'),
  SMTP_USER: z.string().describe('SMTP User Email'),
  SMTP_PASS: z.string().describe('SMTP App Password'),
  SMTP_FROM: z.string().default('"Topos" <no-reply@example.com>'),
  // Resolved by `resolvePublicAppUrl` below, which enforces the production
  // rules and strips a trailing slash. No default here on purpose: the
  // development default belongs to the resolver, not to the schema, so a
  // production deployment that omits it fails with a message that says so.
  APP_URL: z.string().optional(),
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.string().default('6379'),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_URL: z.string().min(1).optional(),
  REDIS_REQUIRED: booleanEnv,
  ENABLE_TEST_ROUTES: booleanEnv,
  ALLOW_DEMO_SEED: booleanEnv,
  CSRF_SECRET: z
    .string()
    .min(32, 'CSRF_SECRET must be at least 32 characters long'),
  VAPID_PUBLIC_KEY: z.string().optional().describe('Web Push VAPID Public Key'),
  VAPID_PRIVATE_KEY: z
    .string()
    .optional()
    .describe('Web Push VAPID Private Key'),
  TOKEN_ISSUER: z.string().min(1, 'TOKEN_ISSUER is required'),
  TOKEN_AUDIENCE: z.string().min(1, 'TOKEN_AUDIENCE is required'),
  INTERNAL_ACTION_SECRET: z
    .string()
    .min(32, 'INTERNAL_ACTION_SECRET must be at least 32 characters long'),
  MFA_ENCRYPTION_KEY: z
    .string()
    .min(
      32,
      'MFA_ENCRYPTION_KEY must be at least 32 characters long for AES-256',
    ),
  MFA_KEY_V1: z.string().min(32).optional(),
  MFA_KEY_V2: z.string().min(32).optional(),
  MFA_KEY_V3: z.string().min(32).optional(),
  // Import staging limits — `system_architecture.md` § 8 (values owner-documented
  // 2026-11-06). `IMPORT_TEMP_DIR` defaults to a *dedicated* directory inside the
  // OS temp root: import artifacts still never land under the served application
  // tree, but the TTL sweep is not pointed at the shared temp root itself, where
  // it would have deleted other applications' files.
  IMPORT_MAX_FILE_BYTES: z.string().default('5242880'),
  IMPORT_MAX_ROWS: z.string().default('1000'),
  IMPORT_TEMP_DIR: z.string().default(path.join(os.tmpdir(), 'topos-import')),
  IMPORT_REVIEW_TTL_MINUTES: z.string().default('120'),
  // HMAC key for the resource-scoped rate-limit buckets (invitation completion,
  // password-reset request and completion). Optional here:
  // `resolveRateLimitKeySecret` owns validation and the development default, so
  // its production refusal carries a message that explains the consequence.
  RATE_LIMIT_KEY_SECRET: z.string().optional(),

  // BR-5.9 / BR-5.17: how long past `Attempt.expiresAt` a save or a submission is
  // still accepted. Owner decision, 2026-12-03: **30 seconds**.
  //
  // Deliberately a whole, non-negative number of seconds and nothing else: a
  // fractional or negative grace would make the boundary meaningless (a negative
  // value would end the attempt before it started), so the value is rejected at
  // boot rather than silently coerced. There is no upper bound — a deployment may
  // want a generous grace — and no production-specific rule, because the rule it
  // implements is a product decision, not an environment one.
  ATTEMPT_SUBMIT_GRACE_SECONDS: z
    .string()
    .default('30')
    .refine((value) => /^\d+$/.test(value.trim()), {
      message: 'ATTEMPT_SUBMIT_GRACE_SECONDS must be a whole number of seconds',
    }),

  // --- Packet Tracer practical exams -------------------------------------
  //
  // The origin the automation adapter calls back on. Validated by
  // `resolveAdapterApiUrl`, which owns the format rules and the production
  // requirement — the same split `APP_URL` and `RATE_LIMIT_KEY_SECRET` use.
  //
  // Declared here so the value reaches `config` through one path that every
  // process reads, instead of being a `process.env` read in the dispatch service
  // and another in the adapter. It was previously documented only in
  // `.env.example`, under the adapter's own heading, with the wrong port.
  PACKET_TRACER_API_URL: z.string().optional(),
  // Read only to decide whether the feature is in use at all, which is what
  // makes the URL above required in production. The secret itself is **not**
  // copied into `config`: `adapter-auth.middleware.js` reads it from the
  // environment on each request, so it is never held in a module-level object
  // that could be logged or serialised.
  PACKET_TRACER_ADAPTER_TOKEN: z.string().optional(),
});

const env = envSchema.parse(process.env);

const trustProxy = (() => {
  if (env.TRUST_PROXY === 'true') return 1;
  if (env.TRUST_PROXY === 'false') return false;

  const hops = Number.parseInt(env.TRUST_PROXY, 10);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error(
      'TRUST_PROXY must be false, true, or a non-negative hop count.',
    );
  }
  return hops;
})();

if (env.NODE_ENV === 'production' && env.ENABLE_TEST_ROUTES === true) {
  throw new Error('ENABLE_TEST_ROUTES must be false in production.');
}

const redisRequired = env.REDIS_REQUIRED ?? env.NODE_ENV === 'production';

// Fails at boot rather than at the first invitation: a missing or unusable
// public origin in production is a deployment error, not a runtime warning.
const appUrl = resolvePublicAppUrl(env.APP_URL, env.NODE_ENV);

// Same reasoning for the rate-limit key secret: in production a predictable key
// would make every invitation's bucket computable, so an unset or weak value
// stops the process here instead of silently weakening the limiter.
const rateLimitKeySecret = resolveRateLimitKeySecret(
  env.RATE_LIMIT_KEY_SECRET,
  env.NODE_ENV,
);

// The adapter's callback origin — one value both the API process and the adapter
// process must agree on. Fails at boot in production when the feature is enabled
// and the value is absent, rather than at the dispatch step of a teacher's test.
const packetTracerEnabled = Boolean(env.PACKET_TRACER_ADAPTER_TOKEN);
const adapterApiUrl = resolveAdapterApiUrl({
  value: env.PACKET_TRACER_API_URL,
  nodeEnv: env.NODE_ENV,
  port: parseInt(env.PORT, 10),
  enabled: packetTracerEnabled,
});

export const config = {
  port: parseInt(env.PORT, 10),
  trustProxy,
  redis: {
    host: env.REDIS_HOST,
    port: parseInt(env.REDIS_PORT, 10),
    password: env.REDIS_PASSWORD,
    url: env.REDIS_URL,
    required: redisRequired,
    enabled: redisRequired || Boolean(env.REDIS_URL),
  },
  db: {
    url:
      process.env.DATABASE_URL ||
      'postgresql://postgres:postgres@localhost:5432/express-app',
  },
  jwt: {
    // Legacy key name kept so existing imports (core/utils/auth.js token
    // generators) keep working; values come from TOKEN_ACCESS_TTL/TOKEN_REFRESH_TTL.
    accessExpires: env.TOKEN_ACCESS_TTL,
    refreshExpires: env.TOKEN_REFRESH_TTL,
  },
  paseto: {
    privateKey: env.PASETO_PRIVATE_KEY,
    publicKey: env.PASETO_PUBLIC_KEY,
  },
  auth: {
    pepper: env.AUTH_PEPPER,
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  email: {
    host: env.SMTP_HOST,
    port: parseInt(env.SMTP_PORT, 10),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM,
  },
  csrf: {
    secret: env.CSRF_SECRET,
  },
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  },
  token: {
    issuer: env.TOKEN_ISSUER,
    audience: env.TOKEN_AUDIENCE,
  },
  internalActionSecret: env.INTERNAL_ACTION_SECRET,
  rateLimit: {
    // Shared by every instance that shares the Redis rate-limit store; rotating
    // it changes every invitation's bucket, which resets the effective counters.
    keySecret: rateLimitKeySecret,
  },
  import: {
    maxFileBytes: Number.parseInt(env.IMPORT_MAX_FILE_BYTES, 10),
    maxRows: Number.parseInt(env.IMPORT_MAX_ROWS, 10),
    tempDir: env.IMPORT_TEMP_DIR,
    reviewTtlMinutes: Number.parseInt(env.IMPORT_REVIEW_TTL_MINUTES, 10),
  },
  mfaEncryptionKey: env.MFA_ENCRYPTION_KEY,
  attempt: {
    // BR-5.9 / BR-5.17. Read here once so every deadline comparison in the
    // academic module takes its grace from one value instead of a literal.
    submitGraceSeconds: Number.parseInt(env.ATTEMPT_SUBMIT_GRACE_SECONDS, 10),
  },
  mfaEncryptionKeys: (() => {
    const keys = {};
    if (env.MFA_KEY_V1) keys[1] = env.MFA_KEY_V1;
    else keys[1] = env.MFA_ENCRYPTION_KEY;
    if (env.MFA_KEY_V2) keys[2] = env.MFA_KEY_V2;
    if (env.MFA_KEY_V3) keys[3] = env.MFA_KEY_V3;
    return Object.freeze(keys);
  })(),
  mfaActiveKeyVersion: (() => {
    const versions = [];
    const envAny = env;
    if (envAny.MFA_KEY_V1) versions.push(1);
    if (envAny.MFA_KEY_V2) versions.push(2);
    if (envAny.MFA_KEY_V3) versions.push(3);
    return versions.length > 0 ? Math.max(...versions) : 1;
  })(),
  env: env.NODE_ENV,
  testRoutesEnabled:
    env.NODE_ENV !== 'production' && env.ENABLE_TEST_ROUTES === true,
  allowDemoSeed: env.NODE_ENV !== 'production' && env.ALLOW_DEMO_SEED === true,
  corsOrigins: env.CORS_ORIGIN.split(',').map((o) => o.trim()),
  appUrl,
  packetTracer: {
    // Whether the practical-exam feature is configured on this deployment at all.
    // The credential itself is deliberately absent — see the schema comment.
    enabled: packetTracerEnabled,
    apiUrl: adapterApiUrl.apiUrl,
    apiUrlSource: adapterApiUrl.source,
  },
};
