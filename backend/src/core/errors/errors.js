export class AppError extends Error {
  constructor(
    message,
    statusCode = 500,
    isOperational = true,
    code = null,
    details = null,
  ) {
    super(message);
    this.message = message;
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    // C-10: stable machine-readable code for authentication failures. `null`
    // keeps every pre-existing error response byte-identical.
    this.code = code;
    // Stage 2: optional structured field-level detail. Only validation errors
    // populate it, and the central handler copies it into `errors`.
    this.details = details;
    // Deliberately NOT `Object.setPrototypeOf(this, AppError.prototype)`.
    //
    // That line is the workaround for extending a built-in under an ES5
    // transpile target. This backend has no transpile target: `package.json`
    // runs `src/index.js` directly ("No build step needed for backend"), the
    // runtime image copies `src` verbatim onto Node 22.18+, and no bundler or
    // transpiler is a dependency. Native class inheritance already links an
    // instance to the class `new` actually constructed.
    //
    // Applied here it did the opposite of what it looks like: it rewrote every
    // subclass instance's prototype to `AppError.prototype`, so
    // `new ForbiddenError(...) instanceof ForbiddenError` was false and
    // `err.constructor.name` reported `AppError` for all of them - which is the
    // name `errorNameOf` in the error middleware exists to make specific.
    // Re-adding it will break the subclass tests in
    // `__tests__/app-error-prototype.test.js`.
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized', code = null) {
    super(message, 401, true, code);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', code = null) {
    super(message, 403, true, code);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'Bad Request', code = null, details = null) {
    super(message, 400, true, code, details);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not Found', code = null) {
    super(message, 404, true, code);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Conflict', code = null) {
    super(message, 409, true, code);
  }
}

/**
 * A dependency the server needs is unavailable, so the request cannot be
 * completed — and retrying is not guaranteed to help while the cause persists.
 *
 * Used by grading when the cover search cannot decide an answer inside its node
 * budget: the attempt is valid and the request is well formed, but no score may
 * be invented. Its `GradingUnavailableError` subclass keeps the undecidable
 * question ids on the error instance for internal diagnostics only. They are
 * deliberately **not** passed as `details`, so they never appear in a public
 * `details` field or in an HTTP response; `error.middleware.js` turns only
 * array-shaped `details` into the body's `errors[]`.
 */
export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service Unavailable', code = null, details = null) {
    super(message, 503, true, code, details);
  }
}
