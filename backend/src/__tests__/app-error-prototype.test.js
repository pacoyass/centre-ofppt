import { beforeEach, describe, expect, it, vi } from 'vitest';

import { config } from '../core/config/index.js';
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../core/errors/errors.js';
import { errorHandler } from '../core/middlewares/error.middleware.js';

/**
 * The `AppError` prototype chain, and how the error middleware sees it.
 *
 * `AppError` used to call `Object.setPrototypeOf(this, AppError.prototype)`,
 * which rewrote every subclass instance's prototype to the base class. The
 * status codes stayed right, so an HTTP-level test could not tell - but
 * `instanceof` on any subclass was false, and the middleware's `errorNameOf`
 * reported `AppError` for all of them instead of the class actually thrown.
 *
 * These tests pin both consequences, and the middleware's own behaviour, so the
 * line cannot come back unnoticed.
 */
vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { logger } = await import('../core/utils/logger.js');

/** Every subclass the module exports, with the status it declares. */
const SUBCLASSES = [
  ['UnauthorizedError', UnauthorizedError, 401, 'Unauthorized'],
  ['ForbiddenError', ForbiddenError, 403, 'Forbidden'],
  ['BadRequestError', BadRequestError, 400, 'Bad Request'],
  ['NotFoundError', NotFoundError, 404, 'Not Found'],
  ['ConflictError', ConflictError, 409, 'Conflict'],
];

/** Minimal Express response double: records what the handler answered. */
function makeRes() {
  const captured = { status: null, body: null };
  const res = {
    status(code) {
      captured.status = code;
      return res;
    },
    json(body) {
      captured.body = body;
      return res;
    },
  };
  return { res, captured };
}

const makeReq = (overrides = {}) => ({
  requestId: 'req-1',
  method: 'POST',
  originalUrl: '/api/superadmin/users/u1/mfa-reminder?token=secret-value',
  user: { userId: 'sa-1' },
  ...overrides,
});

/** Runs the real handler and returns what it answered. */
function run(err, reqOverrides) {
  const { res, captured } = makeRes();
  const next = vi.fn();
  errorHandler(err, makeReq(reqOverrides), res, next);
  return captured;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('AppError instance identity', () => {
  it('is an instance of itself and of Error', () => {
    const error = new AppError('boom');

    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(Error);
    expect(Object.getPrototypeOf(error)).toBe(AppError.prototype);
  });

  it('keeps its prototype as AppError.prototype, not a rewritten object', () => {
    expect(AppError.prototype.constructor).toBe(AppError);
  });
});

describe('every subclass is an instance of itself, AppError and Error', () => {
  for (const [name, ErrorClass, statusCode] of SUBCLASSES) {
    it(`${name}`, () => {
      const error = new ErrorClass('x');

      expect(error, `${name} must be an instance of itself`).toBeInstanceOf(
        ErrorClass,
      );
      expect(error).toBeInstanceOf(AppError);
      expect(error).toBeInstanceOf(Error);
      // The chain is the point: the instance sits on its own prototype, whose
      // parent is the base class.
      expect(Object.getPrototypeOf(error)).toBe(ErrorClass.prototype);
      expect(Object.getPrototypeOf(ErrorClass.prototype)).toBe(
        AppError.prototype,
      );
      expect(error.statusCode).toBe(statusCode);
    });
  }

  it('reports its own constructor, which the log context reads', () => {
    for (const [name, ErrorClass] of SUBCLASSES) {
      expect(new ErrorClass('x').constructor.name).toBe(name);
    }
    // The base class reports itself, so nothing is lost by the fix.
    expect(new AppError('x').constructor.name).toBe('AppError');
  });

  it('is not an instance of a sibling class', () => {
    // The chain must be a hierarchy, not a free-for-all.
    expect(new ForbiddenError('x')).not.toBeInstanceOf(NotFoundError);
    expect(new NotFoundError('x')).not.toBeInstanceOf(ConflictError);
  });
});

describe('the public contract is unchanged', () => {
  it('keeps name, message and statusCode', () => {
    const error = new ForbiddenError('Not allowed');

    // `name` is inherited from `Error.prototype` and none of these classes
    // overrides it - that is pre-existing behaviour, preserved on purpose.
    expect(error.name).toBe('Error');
    expect(error.message).toBe('Not allowed');
    expect(error.statusCode).toBe(403);
  });

  it('applies the documented constructor defaults', () => {
    const error = new AppError('boom');

    expect(error.statusCode).toBe(500);
    expect(error.isOperational).toBe(true);
    expect(error.code).toBeNull();
    expect(error.details).toBeNull();
  });

  it('keeps the custom properties each subclass passes through', () => {
    const error = new BadRequestError('Bad payload', 'VALIDATION', [
      { field: 'status', message: 'required' },
    ]);

    expect(error.statusCode).toBe(400);
    expect(error.code).toBe('VALIDATION');
    expect(error.details).toEqual([{ field: 'status', message: 'required' }]);
    expect(error.isOperational).toBe(true);
  });

  it('keeps the default messages of every subclass', () => {
    for (const [name, ErrorClass, , defaultMessage] of SUBCLASSES) {
      expect(new ErrorClass().message, `${name} default message`).toBe(
        defaultMessage,
      );
    }
  });

  it('stays a real Error for stack and catch purposes', () => {
    const error = new NotFoundError('Missing');

    expect(typeof error.stack).toBe('string');
    expect(error instanceof Error).toBe(true);
    try {
      throw error;
    } catch (caught) {
      expect(caught).toBeInstanceOf(NotFoundError);
      expect(caught.statusCode).toBe(404);
    }
  });
});

describe('the error middleware recognises the repaired instances', () => {
  it('describes each application error to the client', () => {
    // The `instanceof AppError` branch in the handler is what makes an error
    // safe to echo; a flattened prototype passed it too, so this pins the
    // status and body rather than the mechanism.
    const cases = [
      [new BadRequestError('Bad payload'), 400, 'BAD_REQUEST'],
      [new UnauthorizedError('No token'), 401, 'UNAUTHORIZED'],
      [new ForbiddenError('Not allowed'), 403, 'FORBIDDEN'],
      [new NotFoundError('Missing'), 404, 'NOT_FOUND'],
      [new ConflictError('Clash'), 409, 'CONFLICT'],
    ];

    for (const [error, status, code] of cases) {
      const { status: answered, body } = run(error);
      expect(answered, `${code} status`).toBe(status);
      expect(body).toMatchObject({
        status: 'error',
        code,
        message: error.message,
        requestId: 'req-1',
      });
    }
  });

  it('copies field-level details only when the error carries some', () => {
    const withDetails = run(
      new BadRequestError('Bad payload', 'VALIDATION', [{ field: 'x' }]),
    );
    expect(withDetails.body.errors).toEqual([{ field: 'x' }]);

    const withoutDetails = run(new BadRequestError('Bad payload'));
    expect(withoutDetails.body).not.toHaveProperty('errors');
  });

  it('prefers an explicit code over the status default', () => {
    const { body } = run(new AppError('Archived', 409, true, 'CLASS_ARCHIVED'));
    expect(body.code).toBe('CLASS_ARCHIVED');
  });

  it('names the class that was actually thrown in the log context', () => {
    // This is what the prototype fix restores: before it, `constructor.name`
    // resolved through the flattened prototype and reported `AppError` for
    // every subclass, so the log could not tell the classes apart.
    run(new ForbiddenError('Not allowed'));

    const [message, context] = logger.warn.mock.calls[0];
    expect(message).toBe('POST /api/superadmin/users/u1/mfa-reminder -> 403');
    expect(context.errorName).toBe('ForbiddenError');
    // The query string is dropped, so a token cannot reach the log.
    expect(message).not.toContain('secret-value');
    expect(context.path).toBe('/api/superadmin/users/u1/mfa-reminder');
  });

  it('logs a 5xx application error at error level', () => {
    run(new AppError('Boom', 503, true, 'SERVICE_UNAVAILABLE'));

    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][1].errorName).toBe('AppError');
    expect(logger.error.mock.calls[0][1].status).toBe(503);
  });
});

describe('unknown ordinary errors keep the generic behaviour', () => {
  it('is masked as INTERNAL_ERROR and never described', () => {
    const { status, body } = run(new Error('connection string leaked here'));

    expect(status).toBe(500);
    expect(body).toMatchObject({
      status: 'error',
      code: 'INTERNAL_ERROR',
      requestId: 'req-1',
    });
    // Outside development the original message is not echoed.
    expect(body.message).toBe(
      config.env === 'development'
        ? 'connection string leaked here'
        : 'Internal Server Error',
    );
  });

  it('never puts a stack in the response', () => {
    const { body } = run(new Error('boom'));

    expect(body).not.toHaveProperty('stack');
    expect(JSON.stringify(body)).not.toContain('at ');
  });

  it('logs it at error level, named by its own constructor', () => {
    run(new Error('boom'));

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [, context] = logger.error.mock.calls[0];
    expect(context.code).toBe('INTERNAL_ERROR');
    expect(context.errorName).toBe('Error');
  });
});
