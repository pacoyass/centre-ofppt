/**
 * Pure helpers for the A-1-h owner bootstrap CLI (`scripts/assign-role.js`).
 *
 * This module is deliberately free of side effects and of any dependency on
 * the database, the Prisma client, application services, the filesystem, the
 * network, password hashing or child processes, so it can be imported and
 * unit-tested without `DATABASE_URL` and without `AUTH_PEPPER`.
 *
 * It carries no business logic: the advisory lock, the eligibility guards,
 * the transaction and every write live in `scripts/assign-role.js`.
 */

import { z } from 'zod';

/**
 * The exact roles granted by the one-time production bootstrap. Owner-approved
 * (A-1-h): the first account is both platform and academic operator.
 */
export const BOOTSTRAP_ROLES = Object.freeze(['SUPERADMIN', 'TEACHER']);

/**
 * Audit marker written by the bootstrap.
 *
 * Deliberately distinct from the `owner_role_bootstrap` marker used by the
 * additive role-assignment mode, so the historical guard can never mistake an
 * ordinary role assignment for a completed account bootstrap.
 */
export const BOOTSTRAP_CONTEXT = 'owner_bootstrap_create';

/**
 * Fixed PostgreSQL transaction-scoped advisory lock key.
 *
 * MUST NEVER CHANGE. PostgreSQL only excludes two sessions that contend for
 * the same key: if a future CLI version used a different key, an old and a new
 * binary could bootstrap concurrently. The value is arbitrary but permanent.
 */
export const BOOTSTRAP_LOCK_KEY = 773311001n;

/** Same minimum as the HTTP boundary (`modules/auth/schemas/auth.schemas.js`). */
export const PASSWORD_MIN_LENGTH = 12;

/**
 * Same five rules as the HTTP boundary. Kept in this module because
 * `auth.schemas.js` does not export its schema; see the drift note in
 * `docs/architecture/a1h_role_seed_bootstrap.md`.
 *
 * No pattern may carry the `g` flag: `RegExp.prototype.test` is stateful for
 * global patterns and would reject valid passwords on every second call.
 */
export const PASSWORD_RULES = Object.freeze([
  {
    pattern: /[A-Z]/,
    message: 'Password must contain at least one uppercase letter',
  },
  {
    pattern: /[a-z]/,
    message: 'Password must contain at least one lowercase letter',
  },
  {
    pattern: /[0-9]/,
    message: 'Password must contain at least one digit',
  },
  {
    pattern: /[@$!%*?&#^()_\-+=[\]{}|\\:";'<>,./~`]/,
    message: 'Password must contain at least one special character',
  },
]);

/**
 * Validation failure raised before any database work. Messages never contain
 * the supplied password value.
 */
export class BootstrapCliError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BootstrapCliError';
  }
}

/** Boolean flags mapped to the option field they set. */
const BOOLEAN_FLAGS = Object.freeze({
  '--help': 'help',
  '--dry-run': 'dryRun',
  '--create-account': 'createAccount',
  '--confirm-bootstrap': 'confirmBootstrap',
  '--password-stdin': 'passwordStdin',
});

/** Flags that take a value, mapped to the option field they set. */
const VALUE_FLAGS = Object.freeze({
  '--email': 'email',
  '--role': 'role',
});

/**
 * Flags that would carry a secret through argv. Rejected as unknown so the
 * operator gets a hard failure instead of a silent accept-and-ignore.
 */
const FORBIDDEN_FLAGS = Object.freeze(['--password', '--password-hash']);

/**
 * Recorded in place of any positional token. The CLI accepts no positional
 * arguments, so such a token is always a mistake — and redacting it guarantees
 * that a mistyped password can never reach stderr.
 */
export const REDACTED_TOKEN = '(unexpected value)';

/**
 * Flags that select the account-creation mode. Any of them routes the CLI away
 * from the legacy additive mode, so a legacy invocation is never revalidated by
 * the stricter create-mode rules.
 */
export const CREATE_MODE_FLAGS = Object.freeze([
  '--create-account',
  '--confirm-bootstrap',
  '--password-stdin',
]);

/**
 * Parse `process.argv.slice(2)`-shaped tokens.
 *
 * Accepts both `--flag value` and `--flag=value`. Never throws: malformed
 * input is collected in `unknown` / `missingValues` so the caller can decide.
 */
export function parseArgs(argv) {
  const tokens = Array.isArray(argv) ? argv : [];
  const options = {
    help: false,
    dryRun: false,
    createAccount: false,
    confirmBootstrap: false,
    passwordStdin: false,
    email: undefined,
    role: undefined,
    unknown: [],
    missingValues: [],
  };

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (typeof token !== 'string' || !token.startsWith('--')) {
      // The CLI takes no positional arguments, so a bare token is always a
      // mistake. It is redacted rather than echoed: it could be a password a
      // careless operator typed after a flag that expects none.
      options.unknown.push(REDACTED_TOKEN);
      continue;
    }

    const separator = token.indexOf('=');
    const name = separator === -1 ? token : token.slice(0, separator);
    const inlineValue =
      separator === -1 ? undefined : token.slice(separator + 1);

    if (FORBIDDEN_FLAGS.includes(name)) {
      // Report the flag, never its value, and swallow the value so it cannot
      // reappear as an "unknown argument" further down.
      options.unknown.push(name);
      if (inlineValue === undefined) {
        const next = tokens[index + 1];
        if (next !== undefined && !String(next).startsWith('--')) index += 1;
      }
      continue;
    }

    if (Object.hasOwn(BOOLEAN_FLAGS, name)) {
      // `--dry-run=true` is ambiguous; treat it as unknown rather than guess.
      if (inlineValue !== undefined) {
        options.unknown.push(token);
        continue;
      }
      options[BOOLEAN_FLAGS[name]] = true;
      continue;
    }

    if (Object.hasOwn(VALUE_FLAGS, name)) {
      let value = inlineValue;

      if (value === undefined) {
        const next = tokens[index + 1];
        if (next === undefined || String(next).startsWith('--')) {
          options.missingValues.push(name);
          continue;
        }
        value = next;
        index += 1;
      }

      options[VALUE_FLAGS[name]] = value;
      continue;
    }

    options.unknown.push(name);
  }

  return options;
}

/**
 * Normalize and validate an account email exactly as the HTTP boundary does:
 * trim, lowercase, then the same Zod email check used by `auth.schemas.js`.
 */
export function validateEmail(value) {
  const raw = typeof value === 'string' ? value.trim() : '';

  if (!raw) {
    throw new BootstrapCliError(
      '[assign-role] The account email must be supplied explicitly (--email). Nothing was changed.',
    );
  }

  const normalized = raw.toLowerCase();

  if (!z.string().email().safeParse(normalized).success) {
    throw new BootstrapCliError(
      '[assign-role] The supplied email address is not valid. Nothing was changed.',
    );
  }

  return normalized;
}

/**
 * Validate a password against the five application rules. The submitted value
 * is never echoed back in a message.
 */
export function validatePasswordPolicy(value) {
  const password = typeof value === 'string' ? value : '';

  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new BootstrapCliError(
      `[assign-role] Password must be at least ${PASSWORD_MIN_LENGTH} characters. Nothing was changed.`,
    );
  }

  for (const rule of PASSWORD_RULES) {
    if (!rule.pattern.test(password)) {
      throw new BootstrapCliError(
        `[assign-role] ${rule.message}. Nothing was changed.`,
      );
    }
  }

  return password;
}

/**
 * Remove exactly one intended line terminator from text piped on stdin.
 *
 * Both LF and the Windows CRLF are accepted, because `echo` on Windows emits
 * CRLF and leaving the CR behind would silently corrupt the password and change
 * its length. A lone trailing CR is **kept**: it is far more likely to be a
 * password character than a terminator from a broken pipe.
 *
 * Nothing else is trimmed. A trailing space can be part of the password, so no
 * `trim()` is applied anywhere on the password path.
 */
export function stripSingleLineTerminator(raw) {
  const value = typeof raw === 'string' ? raw : '';

  if (value.endsWith('\r\n')) return value.slice(0, -2);
  if (value.endsWith('\n')) return value.slice(0, -1);

  return value;
}

/**
 * Validate the parsed flag combination and report which mode to run.
 *
 * `{ mode: 'help' }`, `{ mode: 'create', email }` or `{ mode: 'legacy' }`.
 * The legacy mode is intentionally not validated here: its behaviour is
 * frozen and owned by `scripts/assign-role.js`.
 */
export function validateBootstrapFlags(options) {
  if (!options || typeof options !== 'object') {
    throw new BootstrapCliError('[assign-role] Invalid CLI options.');
  }

  if (options.unknown?.length) {
    throw new BootstrapCliError(
      `[assign-role] Unknown argument(s): ${options.unknown.join(', ')}. Use --help for usage. Nothing was changed.`,
    );
  }

  if (options.missingValues?.length) {
    throw new BootstrapCliError(
      `[assign-role] Missing value for ${options.missingValues.join(', ')}. Use --help for usage. Nothing was changed.`,
    );
  }

  if (options.help) {
    return { mode: 'help' };
  }

  if (options.passwordStdin && !options.createAccount) {
    throw new BootstrapCliError(
      '[assign-role] --password-stdin is only valid together with --create-account. Nothing was changed.',
    );
  }

  if (options.createAccount || options.confirmBootstrap) {
    if (!options.createAccount) {
      throw new BootstrapCliError(
        '[assign-role] --confirm-bootstrap requires --create-account. Nothing was changed.',
      );
    }

    if (!options.confirmBootstrap) {
      throw new BootstrapCliError(
        '[assign-role] --create-account requires --confirm-bootstrap. Nothing was changed.',
      );
    }

    if (!options.passwordStdin) {
      throw new BootstrapCliError(
        '[assign-role] --create-account requires --password-stdin; a password is never accepted as an argument. Nothing was changed.',
      );
    }

    if (options.role !== undefined) {
      throw new BootstrapCliError(
        `[assign-role] --role is not accepted with --create-account; the bootstrap always assigns ${BOOTSTRAP_ROLES.join(' and ')}. Nothing was changed.`,
      );
    }

    if (options.dryRun) {
      throw new BootstrapCliError(
        '[assign-role] --dry-run is not accepted with --create-account. Nothing was changed.',
      );
    }

    return { mode: 'create', email: validateEmail(options.email) };
  }

  return { mode: 'legacy' };
}

/** True when the invocation targets the account-creation mode. */
export function isCreateModeInvocation(argv) {
  const tokens = Array.isArray(argv) ? argv : [];

  return tokens.some((token) =>
    CREATE_MODE_FLAGS.some(
      (flag) => token === flag || String(token).startsWith(`${flag}=`),
    ),
  );
}
