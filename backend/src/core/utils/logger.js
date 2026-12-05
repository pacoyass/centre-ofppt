import morgan from 'morgan';
import winston from 'winston';
import { config } from '../config/index.js';

const { combine, timestamp, printf, colorize, errors } = winston.format;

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
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' }),
  ],
});

if (config.env !== 'production') {
  logger.add(
    new winston.transports.Console({
      format: combine(colorize(), logFormat),
    }),
  );
}

// Custom morgan stream to use winston
const stream = {
  write: (message) => logger.info(message.trim()),
};

export const httpLogger = morgan(
  config.env === 'development' ? 'dev' : 'combined',
  { stream },
);
