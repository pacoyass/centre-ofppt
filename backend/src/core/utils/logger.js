import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import morgan from 'morgan';
import winston from 'winston';
import { config } from '../config/index.js';

const { combine, timestamp, printf, colorize, errors } = winston.format;

/**
 * Where the file transports write.
 *
 * `LOG_DIR` is a **test seam, not a production knob**: unset, the value is exactly
 * what it always was (`logs/`, relative to the working directory), and the two paths
 * below are byte-identical to the string literals they replaced.
 *
 * It exists because 91 of this project's 130 test files import the application stack
 * without mocking the logger. A single full-suite run appended ~680 KB of fixture
 * data to the real `logs/` — including a synthetic `postgresql://user:pass@host`
 * emitted by a redaction test, plus hundreds of `[Audit]` and `[RateLimit]` lines. A
 * fixture that looks like a credential is the worst noise to find while reading an
 * incident: it is indistinguishable from the real thing at a glance.
 *
 * Redirecting the directory fixes that for every suite at once, and unlike mocking
 * the logger in 91 files it keeps the real transports in the loop, so a transport
 * failure still surfaces during tests.
 */
export const LOG_DIR = process.env.LOG_DIR?.trim() || 'logs';

/** Forward slashes on purpose, so the unset default matches the old literals. */
export const ERROR_LOG_PATH = `${LOG_DIR}/error.log`;
export const COMBINED_LOG_PATH = `${LOG_DIR}/combined.log`;

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'token',
  'tokenHash',
  'refreshToken',
  'accessToken',
  'secret',
  'authorization',
  'cookie',
  'cookies',
  'x-action-secret',
  'x-csrf-token',
  'csrfToken',
  'mfaSecret',
]);

export function redact(obj, depth = 0) {
  if (depth > 10) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => {
      if (typeof item === 'object' && item !== null)
        return redact(item, depth + 1);
      return item;
    });
  }
  if (obj !== null && typeof obj === 'object') {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (SENSITIVE_KEYS.has(key) || SENSITIVE_KEYS.has(lowerKey)) {
        result[key] = '[REDACTED]';
      } else if (typeof value === 'object' && value !== null) {
        result[key] = redact(value, depth + 1);
      } else {
        result[key] = value;
      }
    }
    return result;
  }
  return obj;
}

// `redact` returns a NEW plain object. Returning it from a winston format
// drops the non-enumerable `Symbol.for('level')` / `Symbol.for('splat')`
// metadata that every transport reads, so each record was silently discarded
// and nothing reached any transport. The redacted values are copied back onto
// the original `info` object instead, which preserves those symbols.
const sanitizeFormat = winston.format((info) => {
  const sanitized = redact(info);
  for (const key of Object.keys(info)) delete info[key];
  Object.assign(info, sanitized);
  return info;
});

const logFormat = printf(({ level, message, timestamp, stack }) => {
  return `${timestamp} ${level}: ${stack || message}`;
});

/**
 * Writes a fatal diagnostic through a path that cannot throw.
 *
 * ## Why this is not `logger.error`
 *
 * The `uncaughtException` handler's job is to report the crash and get the process
 * to exit. It used to do that with `logger.error`, which routes through the same
 * transports that may be the reason the process is crashing — and if that call
 * throws, the throw happens *inside the handler*, becoming a new
 * `uncaughtException` that calls the handler again.
 *
 * That is what happened: a closed stdout pipe made every console write throw
 * `EPIPE`, the handler logged through the same console transport, and the process
 * produced **25,760** crash entries in one second. The handler never reached the
 * shutdown that would have exited the process, so it stayed alive with its HTTP
 * listener gone and a worker job it could no longer finalize.
 *
 * So this writes to a **file** — a directory, not a pipe, so it cannot block on a
 * reader — in the same JSON shape the file transports emit, and then to `stderr`
 * under a guard, because `stderr` is the very call that threw. Every step is
 * wrapped: at this point there is nothing left to fall back to, and the caller
 * must still be able to exit.
 *
 * @param {string} reason short label, e.g. `uncaughtException`
 * @param {unknown} error the thrown value
 * @returns {void}
 */
export function writeCrashDiagnostic(reason, error) {
  const detail =
    error instanceof Error ? `${error.message}\n${error.stack}` : String(error);

  const record = `${JSON.stringify({
    level: 'error',
    message: `SYSTEM CRASH: ${reason}\n${detail}`,
    service: 'auth-backend',
    timestamp: new Date().toISOString().slice(0, 19).replace('T', ' '),
  })}\n`;

  try {
    mkdirSync(dirname(ERROR_LOG_PATH), { recursive: true });
    appendFileSync(ERROR_LOG_PATH, record);
  } catch {
    // The disk may be full or the directory unwritable. Nothing to do, and the
    // caller still has to exit — so this is deliberately silent.
  }

  try {
    process.stderr.write(record);
  } catch {
    // `EPIPE` on stderr is the failure this whole path exists for.
  }
}

/**
 * Builds a crash reporter that runs at most once.
 *
 * A crash handler that throws is another crash, which calls the handler again. The
 * observed incident was exactly that shape: a closed stdout made every console
 * write throw `EPIPE`, the `uncaughtException` handler reported it through the same
 * console transport, and each throw re-entered the handler — 25,760 entries in one
 * second, with the shutdown that would have exited the process never reached.
 *
 * Extracted rather than inlined so the guard itself is testable: the handler in
 * `index.js` is registered only when `NODE_ENV !== 'test'`, so a property stated
 * there could not be exercised at all.
 *
 * The reporter **does not catch** what `report` throws. A crash handler that
 * silently swallowed its own failure would be worse than one that re-enters once
 * and then refuses: the throw is what the caller uses to decide to exit.
 *
 * @param {(reason:string, error:unknown) => void} [report]
 * @returns {(reason:string, error:unknown) => boolean} `true` when this call
 *   reported, `false` when a crash was already being handled
 */
export function createCrashReporter(report = writeCrashDiagnostic) {
  let reported = false;
  return (reason, error) => {
    if (reported) return false;
    reported = true;
    report(reason, error);
    return true;
  };
}

/**
 * A Console transport that cannot take the process down with it.
 *
 * `winston.transports.Console` writes straight to `process.stdout`
 * (`transports/console.js:87`) and lets a write error propagate. When the process
 * runs with its stdout attached to a pipe that closes — a parent shell exiting, an
 * output collector finishing — every console write throws `EPIPE`, and a logger
 * that throws inside a request handler or a crash handler is an outage.
 *
 * Two properties, both earned from that incident:
 *
 * 1. **A failed write is swallowed and disables the transport.** One broken pipe
 *    means every later write will fail the same way; retrying thousands of times
 *    is what turned a lost console into an unresponsive process. The failure is
 *    reported once, to the file transports, so the reason survives.
 * 2. **The callback is always invoked.** Winston's contract requires it, and a
 *    transport that silently never calls back would stall the logging pipeline
 *    instead of degrading it.
 */
export class SafeConsoleTransport extends winston.transports.Console {
  constructor(options = {}) {
    super(options);
    this.broken = false;
    this.failureReported = false;
  }

  log(info, callback) {
    if (this.broken) {
      if (typeof callback === 'function') callback();
      return undefined;
    }

    try {
      return super.log(info, callback);
    } catch (error) {
      this.broken = true;
      if (!this.failureReported) {
        this.failureReported = true;
        // Reported through the crash path on purpose: `logger.error` would come
        // straight back to this transport.
        writeCrashDiagnostic('console-transport-failed', error);
      }
      if (typeof callback === 'function') callback();
      return undefined;
    }
  }
}

/**
 * Stops a stream write failure from becoming an `uncaughtException`.
 *
 * A synchronous `EPIPE` from `write` is caught by the transport above; the same
 * failure can also arrive asynchronously as an `'error'` event, and an `'error'`
 * event with no listener is thrown. Neither is actionable by the application — an
 * unwritable console is a degradation, not a reason to stop serving requests — so
 * it is recorded once and otherwise ignored.
 *
 * @param {NodeJS.WriteStream} stream
 * @returns {void}
 */
function guardOutputStream(stream) {
  if (!stream || typeof stream.on !== 'function') return;
  stream.on('error', (error) => {
    if (error?.code !== 'EPIPE') writeCrashDiagnostic('stream-error', error);
  });
}

export const logger = winston.createLogger({
  level: config.env === 'development' ? 'debug' : 'info',
  format: combine(
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    errors({ stack: true }),
    sanitizeFormat(),
    winston.format.json(),
  ),
  defaultMeta: { service: 'auth-backend' },
  transports: [
    new winston.transports.File({ filename: ERROR_LOG_PATH, level: 'error' }),
    new winston.transports.File({ filename: COMBINED_LOG_PATH }),
  ],
});

// A transport that emits `'error'` with no listener throws. Losing a log line is
// never worth a crash, so this records the reason and carries on.
logger.on('error', (error) => {
  try {
    process.stderr.write(`[logger] transport error: ${error?.message}\n`);
  } catch {
    // Nothing left to report through.
  }
});

if (config.env !== 'production') {
  logger.add(
    new SafeConsoleTransport({
      format: combine(colorize(), logFormat),
    }),
  );

  // Only when the console transport is in use: output is then part of the
  // logging contract, so its failure modes are this module's concern.
  guardOutputStream(process.stdout);
  guardOutputStream(process.stderr);
}

// Custom morgan stream to use winston
const stream = {
  write: (message) => logger.info(message.trim()),
};

export const httpLogger = morgan(
  config.env === 'development' ? 'dev' : 'combined',
  { stream },
);
