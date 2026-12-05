import path from 'node:path';
import * as Sentry from '@sentry/node';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './core/config/index.js';
import prisma from './core/config/prisma.js';
import {
  closeRedisClient,
  getRedisClient,
  isRedisAvailable,
} from './core/config/redis.js';
import { clientIdentity } from './core/middlewares/client-identity.middleware.js';
import {
  csrfProtection,
  setAnonCookie,
  setCsrfCookie,
} from './core/middlewares/csrf.middleware.js';
import { globalApiLimiter } from './core/middlewares/distributed-limiter.middleware.js';
import {
  errorHandler,
  notFoundHandler,
} from './core/middlewares/error.middleware.js';
import { requestIdMiddleware } from './core/middlewares/request-id.middleware.js';
import { resolveOrganization } from './core/middlewares/tenant.middleware.js';
import { assertRoleCatalogue } from './core/security/rbac-assertion.js';
import { httpLogger, logger } from './core/utils/logger.js';
import { startTokenCleanupTask } from './core/utils/token-cleanup.js';
import appealsRoutes from './modules/academics/routes/appeals.routes.js';
import assessmentRoutes from './modules/academics/routes/assessment.routes.js';
import attemptRoutes from './modules/academics/routes/attempt.routes.js';
import classRoutes from './modules/academics/routes/class.routes.js';
import dashboardRoutes from './modules/academics/routes/dashboard.routes.js';
import enrollmentRoutes from './modules/academics/routes/enrollment.routes.js';
import importRoutes from './modules/academics/routes/import.routes.js';
import resultsRoutes from './modules/academics/routes/results.routes.js';
import studentRoutes from './modules/academics/routes/student.routes.js';
import studentAssessmentRoutes from './modules/academics/routes/student-assessment.routes.js';
import { startImportCleanupTask } from './modules/academics/services/import.service.js';
import activityRoutes from './modules/auth/routes/activity.routes.js';
import adminRoutes from './modules/auth/routes/admin.routes.js';
import authRoutes from './modules/auth/routes/auth.routes.js';
import notificationRoutes from './modules/auth/routes/notification.routes.js';
import superAdminRoutes from './modules/auth/routes/superadmin.routes.js';
import testRoutes from './modules/auth/routes/test.routes.js';
import userRoutes from './modules/auth/routes/user.routes.js';
import { closeRedisConnection } from './queues/connection.js';
import {
  closeNotificationWorker,
  initNotificationWorker,
} from './queues/workers/notification.worker.js';

const app = express();
// Configure this to the exact number of trusted reverse-proxy hops in
// production so rate limits and audit logs use the real client IP.
app.set('trust proxy', config.trustProxy);

// First middleware on purpose: a correlation ID must exist before anything
// that can fail — helmet, CORS, body parsing, CSRF, rate limiting or a route —
// so every handled error can be matched to its log record.
app.use(requestIdMiddleware);

// `Sentry.init` lives in `instrument.js`, loaded by the start scripts with
// `--import` so it runs before this module graph -- and therefore before
// `import express` above, which ESM hoists ahead of any code in this file.
// Initialising here could never patch Express, and the SDK said so on every
// event (`missing_instrumentation: express`). Only error handling stays here.

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (config.corsOrigins.indexOf(origin || '') !== -1) {
      callback(null, true);
    } else {
      logger.warn(`Rejected CORS origin: ${origin}`);
      callback(new Error('Unauthorized origin by CORS policy'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-CSRF-Token',
  ],
  // Stage 3: a browser client cannot read a response header unless it is
  // exposed, and it needs the correlation ID to quote in a bug report. The
  // inbound-header allowlist is deliberately unchanged — the server never
  // reads a client-supplied request ID.
  exposedHeaders: ['X-CSRF-Token', 'X-Request-ID'],
};

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'https://accounts.google.com'],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameSrc: ["'self'", 'https://accounts.google.com'],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"],
        upgradeInsecureRequests: [],
      },
    },
    strictTransportSecurity: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
  }),
);
app.use(cors(corsOptions));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ limit: '1mb', extended: true }));
app.use(cookieParser());
app.use(httpLogger);
app.use(
  '/uploads',
  express.static(path.join(process.cwd(), 'public', 'uploads')),
);
// Tenant context — currently a no-op; extend `tenant.middleware.js` to enable org-based multi-tenancy
app.use(resolveOrganization);

// Client identity — must precede every limiter. When the Next.js server signed
// the real client address, `req.clientIp` is set and the address-keyed limiters
// stop sharing one platform-wide bucket; otherwise this is a no-op and they key
// on `req.ip` exactly as before.
app.use(clientIdentity);

// Rate Limiting
app.use('/api', globalApiLimiter);

// CSRF Protection
app.use(setAnonCookie);
app.use(setCsrfCookie);
app.use((req, res, next) => {
  const isMutation = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method);
  const isSafePath =
    req.path.includes('/auth/refresh') ||
    req.path.includes('/auth/logout') ||
    req.path.includes('/auth/test');
  if (isMutation && !isSafePath) {
    return csrfProtection(req, res, next);
  }
  if (isMutation && isSafePath) {
    const origin = req.get('Origin');
    const referer = req.get('Referer');
    const allowedOrigins = [config.appUrl, ...config.corsOrigins];
    const originOk = origin && allowedOrigins.includes(origin);
    let refererOk = false;
    if (referer) {
      try {
        refererOk = allowedOrigins.includes(new URL(referer).origin);
      } catch {
        refererOk = false;
      }
    }
    if (!originOk && !refererOk) {
      return res.status(403).json({
        status: 'error',
        code: 'FORBIDDEN',
        message: 'Forbidden',
        requestId: req.requestId ?? null,
      });
    }
  }
  next();
});

// Auth Routes
app.use('/api/auth', authRoutes);
app.use('/api/auth/test', testRoutes);
app.use('/api/auth/activity', activityRoutes);
app.use('/api/users', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/superadmin', superAdminRoutes);

// Academic routes (Roadmap item 1.2 — module scaffolding; Phase 2 adds the rest)
app.use('/api/classes', classRoutes);
// Enrollments addressed by their own id (`PATCH /api/enrollments/:enrollmentId`).
// `POST /api/classes/:classId/enrollments` stays on the class router, because its
// path is addressed under a class.
app.use('/api/enrollments', enrollmentRoutes);
// Phase 3 — class imports (`api_contracts.md` § 4). Only the upload route exists
// so far; the rest of the surface lands with the routes that read it.
app.use('/api/imports', importRoutes);
// Phase 2 — student creation. Listing and editing a student profile land in a
// later slice; an unimplemented path therefore answers 404 rather than
// pretending.
app.use('/api/students', studentRoutes);
app.use('/api/assessments', assessmentRoutes);
// Attempts are addressed by their own id (`GET /api/attempts/:attemptId`), so
// they get their own router rather than a nested one. `POST /` starts an attempt
// in the caller's own name; the two chains are documented in that file.
app.use('/api/attempts', attemptRoutes);
// Student-side discovery (`GET /api/student/assessments`, and one version's
// content). Singular `/api/student` on purpose: it is the caller's own surface,
// while `/api/students` above is the teacher's student management.
app.use('/api/student', studentAssessmentRoutes);
// Student-side published results (GET /api/results). The teacher's view of the
// same data lives under /api/assessments — different owner, different permission.
app.use('/api/results', resultsRoutes);
// Grade appeals — the student's own, and the owning teacher's decisions.
app.use('/api/appeals', appealsRoutes);
// Teacher dashboard — owner-scoped aggregates (api_contracts.md § 9). The
// platform-wide console lives under /api/superadmin and is a different surface.
app.use('/api/dashboard', dashboardRoutes);

// Liveness is intentionally dependency-free so an orchestrator can distinguish
// a running process from a ready application.
app.get('/health/live', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});
app.get('/get-csrf-token', (_req, res) => {
  console.log('get-csrf-token called', res.getHeader('x-csrf-token'));
  const csrfToken = res.getHeader('x-csrf-token') || null;
  res.json({ status: 'ok', csrfToken: csrfToken });
});
// Readiness verifies the dependencies required to serve authenticated traffic.
app.get('/health', async (_req, res) => {
  const checks = { database: 'ok', redis: 'disabled' };

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    checks.database = 'unavailable';
    logger.error('[Health] Database readiness check failed:', error.message);
  }

  if (config.redis.required) {
    getRedisClient();
    checks.redis = isRedisAvailable() ? 'ok' : 'unavailable';
  }

  const ready = Object.values(checks).every(
    (status) => status === 'ok' || status === 'disabled',
  );
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'degraded',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// Unknown API paths answer with the documented JSON error envelope instead of
// Express's default HTML page. Scoped to `/api` so non-API paths keep their
// existing fallback behaviour.
app.use('/api', notFoundHandler);

Sentry.setupExpressErrorHandler(app);
app.use(errorHandler);

if (process.env.NODE_ENV !== 'test') {
  let server;
  let shuttingDown = false;

  const shutdown = async (reason, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`[Shutdown] ${reason}`);

    await Promise.allSettled([
      new Promise((resolve) => {
        if (!server) return resolve();
        server.close(() => resolve());
      }),
      prisma.$disconnect(),
      closeRedisClient(),
      // Ordered rather than raced with the connection close below: stopping the
      // worker needs a live connection, and a race would fail its shutdown and
      // abandon a job that was mid-flight.
      (async () => {
        await closeNotificationWorker();
        await closeRedisConnection();
      })(),
    ]);

    process.exit(exitCode);
  };

  const start = async () => {
    // Roadmap item 1.7: fail closed before serving traffic when the role
    // catalogue is missing or inconsistent. Detection only — never a repair.
    await assertRoleCatalogue(prisma, {
      log: (message) => logger.info(message),
    });

    server = app.listen(config.port, () => {
      logger.info(`Server running on port ${config.port}`);
      startTokenCleanupTask();
      // BR-3.27 / roadmap item 3.5: staging files are never durable, so the
      // periodic sweep expires batches past their review TTL and deletes the
      // artifacts it generated under `IMPORT_TEMP_DIR` — never a foreign file.
      startImportCleanupTask();
      initNotificationWorker();
    });
  };

  start().catch((error) => {
    // A boot failure must always be visible. The logger's transports are
    // asynchronous and process.exit() can drop pending writes, so the reason
    // is also written to stderr synchronously before shutting down.
    process.stderr.write(`[Startup] ${error.message}\n`);
    logger.error(`[Startup] ${error.message}`);
    void shutdown('rbac-assertion-failed', 1);
  });

  process.on('uncaughtException', (err) => {
    const msg =
      err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
    logger.error(`SYSTEM CRASH: uncaughtException\n${msg}`);
    void shutdown('uncaughtException', 1);
  });

  process.on('unhandledRejection', (reason, _promise) => {
    const msg =
      reason instanceof Error
        ? `${reason.message}\n${reason.stack}`
        : String(reason);
    logger.error(`SYSTEM CRASH: unhandledRejection\n${msg}`);
    void shutdown('unhandledRejection', 1);
  });

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

export default app;
