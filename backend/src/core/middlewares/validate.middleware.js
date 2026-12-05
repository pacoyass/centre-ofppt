import { ZodError } from 'zod';
import { BadRequestError } from '../errors/errors.js';

const GENERAL_VALIDATION_MESSAGE = 'Invalid request data';
const FALLBACK_FIELD_MESSAGE = 'Invalid value';
const MAX_FIELD_MESSAGE_LENGTH = 200;

/**
 * Flattens Zod issues into the `errors[]` contract: one entry per distinct
 * `field` / `message` pair, so a schema that reports the same problem twice
 * cannot flood the response. `issue.path` already begins with the source
 * (`body`, `params` or `query`) because the whole request is parsed as one
 * object, so the path is returned as-is.
 * @param {Array<{path?: unknown[], message?: string}>} issues
 * @returns {Array<{field: string, message: string}>}
 */
function toFieldErrors(issues) {
  const seen = new Set();
  const errors = [];

  for (const issue of issues) {
    const field = Array.isArray(issue?.path) ? issue.path.join('.') : '';
    const message = String(issue?.message ?? FALLBACK_FIELD_MESSAGE).slice(
      0,
      MAX_FIELD_MESSAGE_LENGTH,
    );
    const key = `${field}|${message}`;
    if (seen.has(key)) continue;

    seen.add(key);
    errors.push({ field, message });
  }

  return errors;
}

/**
 * Builds the single validation error for this codebase. The middleware uses it,
 * and so does any caller that has to re-parse a request section itself — the
 * roster query parser, for example, because Express 5 query accessors are
 * getter-based and the parsed values cannot be written back. Sharing one
 * factory is what keeps those two paths from drifting into different shapes.
 * @param {Array<{path?: unknown[], message?: string}>} [issues]
 * @returns {BadRequestError}
 */
export function createValidationError(issues = []) {
  return new BadRequestError(
    GENERAL_VALIDATION_MESSAGE,
    'VALIDATION_FAILED',
    toFieldErrors(issues),
  );
}

/**
 * Validates body/query/params against the schema and writes the parsed result
 * back to the request so controllers receive the validated, stripped values.
 *
 * - body/params: replaced with the parsed output (unknown keys removed,
 *   object-shaped injections rejected, transforms/coercions applied).
 * - query: NOT replaced. Express 5 query values are getter-based and may be
 *   plain strings, so parsed objects/numbers cannot be assigned back; query
 *   schemas are validated (400 on violation) but controllers keep raw access.
 *
 * A rejection answers the Stage 2 validation contract: `400`,
 * `code: "VALIDATION_FAILED"`, a safe general message and structured `errors`.
 */
export const validate = (schema) => {
  return async (req, _res, next) => {
    try {
      const parsed = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });
      if (parsed.body !== undefined) req.body = parsed.body;
      if (parsed.params !== undefined) req.params = parsed.params;
      return next();
    } catch (error) {
      if (error instanceof ZodError || (error && error.name === 'ZodError')) {
        return next(createValidationError(error.issues ?? []));
      }
      return next(error);
    }
  };
};
