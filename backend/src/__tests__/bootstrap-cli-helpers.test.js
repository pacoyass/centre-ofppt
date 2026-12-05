import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BOOTSTRAP_CONTEXT,
  BOOTSTRAP_LOCK_KEY,
  BOOTSTRAP_ROLES,
  BootstrapCliError,
  CREATE_MODE_FLAGS,
  isCreateModeInvocation,
  PASSWORD_MIN_LENGTH,
  parseArgs,
  REDACTED_TOKEN,
  stripSingleLineTerminator,
  validateBootstrapFlags,
  validateEmail,
  validatePasswordPolicy,
} from '../../scripts/lib/bootstrap-cli.js';

/**
 * A-1-h: pure CLI helper contract for the one-time account bootstrap.
 *
 * This suite is deliberately database-free. It imports no Prisma client, reads
 * no `DATABASE_URL`, hashes no password and spawns no child process, so it can
 * run in any environment without a PostgreSQL server.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.join(
  HERE,
  '..',
  '..',
  'scripts',
  'lib',
  'bootstrap-cli.js',
);
const CLI_PATH = path.join(HERE, '..', '..', 'scripts', 'assign-role.js');

/** A policy-compliant password reused by several cases. */
const VALID_PASSWORD = 'Abcdefghij1!';
const SECRET_MARKER = 'Sup3rSecret!';

describe('bootstrap-cli helper module', () => {
  it('exposes the owner-approved fixed bootstrap constants', () => {
    expect(BOOTSTRAP_ROLES).toEqual(['SUPERADMIN', 'TEACHER']);
    expect(BOOTSTRAP_CONTEXT).toBe('owner_bootstrap_create');
    expect(BOOTSTRAP_LOCK_KEY).toBe(773311001n);
    expect(typeof BOOTSTRAP_LOCK_KEY).toBe('bigint');
    expect(PASSWORD_MIN_LENGTH).toBe(12);
  });

  it('keeps the constants immutable', () => {
    expect(Object.isFrozen(BOOTSTRAP_ROLES)).toBe(true);
    expect(Object.isFrozen(CREATE_MODE_FLAGS)).toBe(true);
  });

  it('imports zod and no runtime dependency', () => {
    const source = fs.readFileSync(HELPER_PATH, 'utf8');
    const specifiers = [
      ...source.matchAll(/^\s*import\s+[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/gm),
    ].map((match) => match[1]);

    expect(specifiers).toEqual(['zod']);
    expect(source).not.toMatch(/\brequire\s*\(/);
    expect(source).not.toMatch(/(^|[^.\w])import\s*\(/);
    expect(source).not.toMatch(/process\s*\.\s*env/);
  });

  it('reaches no database, filesystem, network or hashing code', () => {
    const source = fs
      .readFileSync(HELPER_PATH, 'utf8')
      // Block comments describe the constraint; only executable code is scanned.
      .replace(/\/\*[\s\S]*?\*\//g, '');

    for (const forbidden of [
      '@prisma/client',
      'config/prisma',
      'DATABASE_URL',
      'AUTH_PEPPER',
      'child_process',
      'node:fs',
      'node:net',
      'node:http',
      'bcrypt',
      'argon2',
      'hashPassword',
      '$transaction',
      '$queryRaw',
      'auditLog',
      'userRoleAssignment',
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });
});

describe('parseArgs', () => {
  it('parses space-separated values', () => {
    const options = parseArgs([
      '--create-account',
      '--confirm-bootstrap',
      '--password-stdin',
      '--email',
      'owner@example.com',
    ]);

    expect(options.createAccount).toBe(true);
    expect(options.confirmBootstrap).toBe(true);
    expect(options.passwordStdin).toBe(true);
    expect(options.email).toBe('owner@example.com');
    expect(options.unknown).toEqual([]);
    expect(options.missingValues).toEqual([]);
  });

  it('parses inline values', () => {
    const options = parseArgs([
      '--create-account',
      '--email=owner@example.com',
    ]);

    expect(options.email).toBe('owner@example.com');
    expect(options.unknown).toEqual([]);
  });

  it('parses the legacy flags too', () => {
    const options = parseArgs(['--email', 'a@b.co', '--role', 'TEACHER']);

    expect(options.email).toBe('a@b.co');
    expect(options.role).toBe('TEACHER');
    expect(options.createAccount).toBe(false);
    expect(options.dryRun).toBe(false);
  });

  it('collects unknown flags instead of throwing', () => {
    const options = parseArgs(['--create-account', '--force']);

    expect(options.unknown).toEqual(['--force']);
  });

  it('rejects a value on a boolean flag as unknown', () => {
    const options = parseArgs(['--dry-run=true']);

    expect(options.unknown).toEqual(['--dry-run=true']);
    expect(options.dryRun).toBe(false);
  });

  it('reports a missing value when the flag ends the argument list', () => {
    const options = parseArgs(['--create-account', '--email']);

    expect(options.missingValues).toEqual(['--email']);
    expect(options.email).toBeUndefined();
  });

  it('reports a missing value when the next token is another flag', () => {
    const options = parseArgs(['--email', '--role', 'TEACHER']);

    expect(options.missingValues).toEqual(['--email']);
    expect(options.role).toBe('TEACHER');
  });

  it('redacts a bare positional token instead of echoing it', () => {
    const options = parseArgs(['create-account']);

    expect(options.unknown).toEqual([REDACTED_TOKEN]);
  });

  it('tolerates a non-array input', () => {
    expect(parseArgs(undefined).unknown).toEqual([]);
  });
});

describe('isCreateModeInvocation', () => {
  it('routes every create-mode flag to the creation path', () => {
    for (const flag of CREATE_MODE_FLAGS) {
      expect(isCreateModeInvocation([flag])).toBe(true);
      expect(isCreateModeInvocation([`${flag}=x`])).toBe(true);
    }
  });

  it('leaves legacy invocations on the legacy path', () => {
    expect(
      isCreateModeInvocation(['--email', 'a@b.co', '--role', 'USER']),
    ).toBe(false);
    expect(isCreateModeInvocation(['--dry-run'])).toBe(false);
    expect(isCreateModeInvocation([])).toBe(false);
  });
});

describe('validateBootstrapFlags', () => {
  it('returns the legacy mode for a legacy invocation', () => {
    const plan = validateBootstrapFlags(
      parseArgs(['--email', 'a@b.co', '--role', 'TEACHER']),
    );

    expect(plan).toEqual({ mode: 'legacy' });
  });

  it('returns the help mode for --help', () => {
    expect(validateBootstrapFlags(parseArgs(['--help']))).toEqual({
      mode: 'help',
    });
    expect(
      validateBootstrapFlags(parseArgs(['--create-account', '--help'])),
    ).toEqual({ mode: 'help' });
  });

  it('accepts the complete creation-mode flag set', () => {
    const plan = validateBootstrapFlags(
      parseArgs([
        '--create-account',
        '--confirm-bootstrap',
        '--password-stdin',
        '--email',
        'Owner@Example.com',
      ]),
    );

    expect(plan).toEqual({ mode: 'create', email: 'owner@example.com' });
  });

  it('rejects an unknown argument', () => {
    expect(() =>
      validateBootstrapFlags(parseArgs(['--create-account', '--force'])),
    ).toThrow(BootstrapCliError);
    expect(() =>
      validateBootstrapFlags(parseArgs(['--create-account', '--force'])),
    ).toThrow(/Unknown argument\(s\): --force/);
  });

  it('rejects an argument that carries a password', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--confirm-bootstrap',
          '--password-stdin',
          '--email',
          'a@b.co',
          '--password',
          SECRET_MARKER,
        ]),
      ),
    ).toThrow(/Unknown argument\(s\): --password/);
  });

  it('rejects a missing flag value', () => {
    expect(() =>
      validateBootstrapFlags(parseArgs(['--create-account', '--email'])),
    ).toThrow(/Missing value for --email/);
  });

  it('never echoes a password passed as a separate argument', () => {
    const options = parseArgs([
      '--password',
      SECRET_MARKER,
      '--email',
      'a@b.co',
    ]);

    expect(options.unknown).toEqual(['--password']);
    expect(options.email).toBe('a@b.co');

    try {
      validateBootstrapFlags(options);
      throw new Error('expected a BootstrapCliError');
    } catch (error) {
      expect(error.message).not.toContain(SECRET_MARKER);
      expect(error.message).not.toContain('Sup3r');
    }
  });

  it('never echoes a password passed inline', () => {
    const options = parseArgs([`--password=${SECRET_MARKER}`]);

    expect(options.unknown).toEqual(['--password']);

    try {
      validateBootstrapFlags(options);
      throw new Error('expected a BootstrapCliError');
    } catch (error) {
      expect(error.message).not.toContain(SECRET_MARKER);
    }
  });

  it('requires --create-account', () => {
    expect(() =>
      validateBootstrapFlags(parseArgs(['--confirm-bootstrap'])),
    ).toThrow(/--confirm-bootstrap requires --create-account/);
  });

  it('requires --confirm-bootstrap', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--password-stdin',
          '--email',
          'a@b.co',
        ]),
      ),
    ).toThrow(/--create-account requires --confirm-bootstrap/);
  });

  it('requires --password-stdin', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--confirm-bootstrap',
          '--email',
          'a@b.co',
        ]),
      ),
    ).toThrow(/requires --password-stdin/);
  });

  it('rejects --password-stdin without --create-account', () => {
    expect(() =>
      validateBootstrapFlags(parseArgs(['--password-stdin'])),
    ).toThrow(/only valid together with --create-account/);
  });

  it('rejects --role in creation mode', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--confirm-bootstrap',
          '--password-stdin',
          '--email',
          'a@b.co',
          '--role',
          'SUPERADMIN',
        ]),
      ),
    ).toThrow(/--role is not accepted with --create-account/);
  });

  it('rejects --dry-run in creation mode', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--confirm-bootstrap',
          '--password-stdin',
          '--email',
          'a@b.co',
          '--dry-run',
        ]),
      ),
    ).toThrow(/--dry-run is not accepted with --create-account/);
  });

  it('requires an email in creation mode', () => {
    expect(() =>
      validateBootstrapFlags(
        parseArgs([
          '--create-account',
          '--confirm-bootstrap',
          '--password-stdin',
        ]),
      ),
    ).toThrow(/email must be supplied explicitly/);
  });

  it('never echoes a password in a validation message', () => {
    const cases = [
      () => validateBootstrapFlags(parseArgs(['--create-account'])),
      () => validateBootstrapFlags(parseArgs(['--password-stdin'])),
      () => validatePasswordPolicy(SECRET_MARKER.slice(0, 4)),
      () => validatePasswordPolicy('alllowercase1!'),
    ];

    for (const run of cases) {
      try {
        run();
        throw new Error('expected a BootstrapCliError');
      } catch (error) {
        expect(error).toBeInstanceOf(BootstrapCliError);
        expect(error.message).not.toContain(SECRET_MARKER);
        expect(error.message).not.toMatch(/Sup3r/);
      }
    }
  });
});

describe('validateEmail', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(validateEmail('  Owner@Example.COM  ')).toBe('owner@example.com');
  });

  it('accepts an already-normalized address unchanged', () => {
    expect(validateEmail('owner@example.com')).toBe('owner@example.com');
  });

  it.each([
    ['', 'empty'],
    ['   ', 'blank'],
    ['owner', 'no domain'],
    ['owner@', 'no host'],
    ['@example.com', 'no local part'],
    ['owner@example', 'no dot in domain'],
    ['owner example@test.com', 'space inside'],
  ])('rejects %s (%s)', (value) => {
    expect(() => validateEmail(value)).toThrow(BootstrapCliError);
  });

  it('rejects a non-string value', () => {
    expect(() => validateEmail(undefined)).toThrow(/email must be supplied/);
    expect(() => validateEmail(42)).toThrow(BootstrapCliError);
  });
});

describe('validatePasswordPolicy', () => {
  it('accepts a compliant password', () => {
    expect(validatePasswordPolicy(VALID_PASSWORD)).toBe(VALID_PASSWORD);
  });

  it('enforces the exact 12-character minimum', () => {
    const eleven = 'Abcdefghi1!';
    expect(eleven).toHaveLength(11);
    expect(() => validatePasswordPolicy(eleven)).toThrow(
      /at least 12 characters/,
    );
    expect(VALID_PASSWORD).toHaveLength(12);
    expect(validatePasswordPolicy(VALID_PASSWORD)).toBe(VALID_PASSWORD);
  });

  it.each([
    ['abcdefghij1!', /uppercase/],
    ['ABCDEFGHIJ1!', /lowercase/],
    ['Abcdefghij!x', /digit/],
    ['Abcdefghij12', /special character/],
  ])('rejects %s', (password, message) => {
    expect(() => validatePasswordPolicy(password)).toThrow(message);
  });

  it('rejects an empty or non-string value', () => {
    expect(() => validatePasswordPolicy('')).toThrow(/at least 12 characters/);
    expect(() => validatePasswordPolicy(undefined)).toThrow(
      /at least 12 characters/,
    );
  });

  it('does not treat a repeated call as stateful', () => {
    expect(validatePasswordPolicy(VALID_PASSWORD)).toBe(VALID_PASSWORD);
    expect(validatePasswordPolicy(VALID_PASSWORD)).toBe(VALID_PASSWORD);
    expect(() => validatePasswordPolicy('abcdefghij1!')).toThrow(/uppercase/);
    expect(() => validatePasswordPolicy('abcdefghij1!')).toThrow(/uppercase/);
  });

  it('never includes the rejected password in the message', () => {
    const rejected = 'short1!AAAA';

    try {
      validatePasswordPolicy(rejected);
      throw new Error('expected a BootstrapCliError');
    } catch (error) {
      expect(error.message).not.toContain(rejected);
    }
  });
});

describe('stripSingleLineTerminator', () => {
  const PASSWORD = 'Abcdefghij1!';

  it('leaves a value with no terminator unchanged', () => {
    expect(stripSingleLineTerminator(PASSWORD)).toBe(PASSWORD);
  });

  it('removes exactly one LF', () => {
    expect(stripSingleLineTerminator(`${PASSWORD}\n`)).toBe(PASSWORD);
  });

  it('removes a Windows CRLF without leaving a stray CR', () => {
    const stripped = stripSingleLineTerminator(`${PASSWORD}\r\n`);

    expect(stripped).toBe(PASSWORD);
    expect(stripped).not.toContain('\r');
    expect(stripped).toHaveLength(PASSWORD.length);
  });

  it('removes only one terminator, not a run of them', () => {
    expect(stripSingleLineTerminator(`${PASSWORD}\n\n`)).toBe(`${PASSWORD}\n`);
    expect(stripSingleLineTerminator(`${PASSWORD}\r\n\r\n`)).toBe(
      `${PASSWORD}\r\n`,
    );
  });

  it('keeps a legitimate trailing space', () => {
    expect(stripSingleLineTerminator('Abcdefghi1! ')).toBe('Abcdefghi1! ');
    expect(stripSingleLineTerminator('Abcdefghi1! \r\n')).toBe('Abcdefghi1! ');
  });

  it('keeps a lone trailing CR, which is not a terminator', () => {
    expect(stripSingleLineTerminator(`${PASSWORD}\r`)).toBe(`${PASSWORD}\r`);
  });

  it('maps empty and non-string input to the empty string', () => {
    expect(stripSingleLineTerminator('')).toBe('');
    expect(stripSingleLineTerminator('\n')).toBe('');
    expect(stripSingleLineTerminator('\r\n')).toBe('');
    expect(stripSingleLineTerminator(undefined)).toBe('');
  });

  it('yields a value the policy accepts, whatever the pipe terminator', () => {
    for (const piped of [PASSWORD, `${PASSWORD}\n`, `${PASSWORD}\r\n`]) {
      expect(validatePasswordPolicy(stripSingleLineTerminator(piped))).toBe(
        PASSWORD,
      );
    }
  });

  it('does not let a terminator inflate a too-short password past the minimum', () => {
    const short = 'Abcdefghi1!';
    expect(short).toHaveLength(11);

    const stripped = stripSingleLineTerminator(`${short}\r\n`);
    expect(stripped).toHaveLength(11);
    expect(() => validatePasswordPolicy(stripped)).toThrow(
      /at least 12 characters/,
    );
  });
});

/**
 * Static guardrails on the CLI itself. A pseudo-terminal cannot be created here
 * without a new dependency, so the two properties that matter are asserted on
 * the source rather than by execution.
 */
describe('assign-role CLI guardrails', () => {
  const CLI_SOURCE = fs.readFileSync(CLI_PATH, 'utf8');

  function readPasswordBody() {
    const start = CLI_SOURCE.indexOf('async function readPasswordFromStdin()');
    expect(start).toBeGreaterThan(-1);

    return CLI_SOURCE.slice(start, start + 1200);
  }

  it('refuses a terminal instead of blocking on it while echoing', () => {
    const body = readPasswordBody();
    const guard = body.indexOf('process.stdin.isTTY');

    expect(guard).toBeGreaterThan(-1);
    // A warning would not be enough: reading a TTY blocks until end-of-input
    // and echoes every character.
    expect(body.slice(guard, guard + 400)).toMatch(
      /throw new BootstrapCliError/,
    );
    expect(body.slice(guard, guard + 400)).not.toMatch(/console\./);
  });

  it('joins the chunks before stripping, so a split CRLF still works', () => {
    expect(CLI_SOURCE).toMatch(
      /stripSingleLineTerminator\(\s*chunks\.join\(''\)\s*\)/,
    );
  });
});
