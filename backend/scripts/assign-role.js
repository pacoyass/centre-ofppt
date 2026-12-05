#!/usr/bin/env node
/**
 * A-1-g/A-1-h owner role bootstrap.
 *
 * Assigns a role to ONE explicitly named account, directly in PostgreSQL,
 * without requiring approval from another application user and without
 * exposing any HTTP endpoint.
 *
 * Usage (legacy, additive role assignment):
 *   node scripts/assign-role.js --email owner@example.com --role TEACHER
 *   npm run role:assign -- --email owner@example.com --role TEACHER
 *   npm run role:assign -- --email owner@example.com --role TEACHER --dry-run
 *
 * Configuration alternative (no CLI args):
 *   ROLE_BOOTSTRAP_EMAIL=owner@example.com
 *   ROLE_BOOTSTRAP_ROLE=TEACHER
 *
 * Usage (one-time first-account creation, A-1-h §5):
 *   printf %s "$BOOTSTRAP_PASSWORD" | npm run role:assign -- \
 *     --create-account --confirm-bootstrap --password-stdin \
 *     --email owner@example.com
 *
 * Safety properties (A-1-h):
 *   - The account email and the role are both required; there is no default
 *     account and no default role.
 *   - Conflicting CLI/env values abort instead of guessing.
 *   - ADDITIVE ONLY: roles are added, never replaced. Granting TEACHER keeps
 *     an existing SUPERADMIN (and any other assignment) intact.
 *   - Idempotent: the (userId, roleId) unique constraint plus an existence
 *     check mean re-running never creates a duplicate assignment.
 *   - Audited with the same AuditAction used by the role-management API.
 *   - `--dry-run` reports the change without writing.
 *   - No credential is read, created or reset by the legacy path.
 *
 * Safety properties of the account-creation mode:
 *   - Requires --create-account, --confirm-bootstrap, --email and
 *     --password-stdin together; a password is never accepted as an argument.
 *   - Runs inside one Prisma interactive transaction whose first statement
 *     takes a fixed PostgreSQL transaction-scoped advisory lock, so two
 *     concurrent bootstraps cannot both succeed.
 *   - Refuses when any SUPERADMIN assignment already exists, and refuses when
 *     an audit event carrying the `owner_bootstrap_create` marker exists.
 *   - Writes the audit row through `tx.auditLog.create(...)`, so an
 *     audit failure aborts the whole transaction instead of committing a partial
 *     bootstrap.
 *   - Creates the account active (`isActive: true`) with `emailVerified` left
 *     at its schema default, and assigns exactly SUPERADMIN + TEACHER with
 *     `assignedById: null` (no authenticated application actor exists).
 *
 * See docs/architecture/a1h_role_seed_bootstrap.md for the runbook.
 */

import { randomUUID } from 'node:crypto';
import prisma from '../src/core/config/prisma.js';
import { AuditAction, AuditService } from '../src/core/utils/audit.service.js';
import { hashPassword } from '../src/core/utils/auth.js';
import {
  BOOTSTRAP_CONTEXT,
  BOOTSTRAP_LOCK_KEY,
  BOOTSTRAP_ROLES,
  BootstrapCliError,
  isCreateModeInvocation,
  parseArgs,
  stripSingleLineTerminator,
  validateBootstrapFlags,
  validatePasswordPolicy,
} from './lib/bootstrap-cli.js';

const ROLE_NAMES = {
  superadmin: 'SUPERADMIN',
  admin: 'ADMIN',
  teacher: 'TEACHER',
  user: 'USER',
};

const USAGE = [
  'Usage: node scripts/assign-role.js --email <account-email> --role <ROLE>',
  '   or: ROLE_BOOTSTRAP_EMAIL=<account-email> ROLE_BOOTSTRAP_ROLE=<ROLE> node scripts/assign-role.js',
  '',
  'The account email and the role must be supplied explicitly; there is no default.',
  `Roles: ${Object.values(ROLE_NAMES).join(', ')}`,
  'Add --dry-run to preview without writing.',
  '',
  'One-time first-account creation (creates the account, then assigns',
  `${BOOTSTRAP_ROLES.join(' + ')} — no other role is accepted):`,
  '  node scripts/assign-role.js --create-account --confirm-bootstrap \\',
  '    --password-stdin --email <account-email>',
  '',
  '  The password is read from stdin, never from an argument:',
  '    printf %s "$BOOTSTRAP_PASSWORD" | npm run role:assign -- \\',
  '      --create-account --confirm-bootstrap --password-stdin --email <account-email>',
  '',
  '  The account is created active. --role and --dry-run are rejected in this mode.',
].join('\n');

function readArg(...names) {
  for (const name of names) {
    const inline = process.argv.find((arg) => arg.startsWith(`--${name}=`));
    if (inline) return inline.slice(`--${name}=`.length);

    const index = process.argv.indexOf(`--${name}`);
    if (index !== -1 && process.argv[index + 1] !== undefined) {
      return process.argv[index + 1];
    }
  }
  return undefined;
}

function fail(message) {
  console.error(`${message}\n`);
  console.error(USAGE);
  process.exit(1);
}

/**
 * Resolve a value supplied both by flag and environment. Supplying the same
 * value twice is fine; supplying two different values is ambiguous and must
 * not be resolved by precedence.
 */
function resolveInput(label, flagNames, envName, normalise) {
  const flagValue = readArg(...flagNames);
  const envValue = process.env[envName];

  if (flagValue && envValue) {
    const a = normalise(flagValue);
    const b = normalise(envValue);
    if (a !== b) {
      fail(
        `[assign-role] Conflicting ${label} configuration: --${flagNames[0]} '${flagValue}' but ${envName} '${envValue}'. Nothing was changed.`,
      );
    }
  }

  const value = flagValue || envValue;
  return value ? normalise(value) : undefined;
}

const normaliseRole = (value) => String(value).trim().toUpperCase();
const normaliseEmail = (value) => String(value).trim().toLowerCase();

/**
 * Read the password from stdin. `--password-stdin` is the only supported
 * channel: an argument would land in the shell history, the process table and
 * any captured argv.
 *
 * A terminal is refused outright. Reading one would block until end-of-input
 * while echoing every character, so the operator would see an apparent hang
 * with the password on screen. Failing immediately is the only safe answer, and
 * there is deliberately no interactive prompt.
 */
async function readPasswordFromStdin() {
  if (process.stdin.isTTY) {
    throw new BootstrapCliError(
      '[assign-role] Refusing to read the password from a terminal: it would echo the value and wait for end-of-input. Pipe it instead, e.g. `printf %s "$BOOTSTRAP_PASSWORD" | npm run role:assign -- --create-account --confirm-bootstrap --password-stdin --email <address>`. Nothing was changed.',
    );
  }

  process.stdin.setEncoding('utf8');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);

  // Joined first, so a CRLF split across two chunks is still recognized.
  return stripSingleLineTerminator(chunks.join(''));
}

/**
 * One-time creation of the first production account.
 *
 * Every check and every write happens inside a single interactive transaction
 * whose first statement takes the fixed, transaction-scoped advisory lock.
 * PostgreSQL releases that lock on commit, on rollback and on connection
 * termination, so a killed process cannot leave a stale lock behind.
 */
async function runCreateMode(argv) {
  const plan = validateBootstrapFlags(parseArgs(argv));

  if (plan.mode === 'help') {
    console.log(USAGE);
    return;
  }

  const email = plan.email;
  // Hashing is deliberately outside the transaction: Argon2 is slow and the
  // advisory lock must not be held across it.
  const password = validatePasswordPolicy(await readPasswordFromStdin());
  const passwordHash = await hashPassword(password);

  const result = await prisma.$transaction(async (tx) => {
    // The bootstrap lock is taken with raw SQL inside the transaction, so it is
    // released automatically when the transaction ends.
    const lockRows = await tx.$queryRaw`
      SELECT pg_try_advisory_xact_lock(${BOOTSTRAP_LOCK_KEY}) AS locked`;

    if (lockRows?.[0]?.locked !== true) {
      throw new BootstrapCliError(
        '[assign-role] Could not acquire the bootstrap lock: another bootstrap may be in progress. Nothing was changed.',
      );
    }

    const existingUser = await tx.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new BootstrapCliError(
        `[assign-role] An account already exists for '${email}'. Nothing was changed; use the role-assignment mode to grant roles to an existing account.`,
      );
    }

    // Resolve the role id, then look for any assignment carrying it. A missing
    // role row means no assignment can reference it, so the result is null,
    // exactly as before.
    const superadminRole = await tx.userRole.findUnique({
      where: { name: 'SUPERADMIN' },
      select: { id: true },
    });

    const existingSuperadmin = superadminRole
      ? await tx.userRoleAssignment.findFirst({
          where: { roleId: superadminRole.id },
          select: { id: true },
        })
      : null;

    if (existingSuperadmin) {
      throw new BootstrapCliError(
        '[assign-role] A SUPERADMIN role assignment already exists, so this system is already initialised. Nothing was changed.',
      );
    }

    // Historical guard. Application-level only: it depends on the marker row
    // surviving, and nothing in the database enforces its uniqueness.
    const markerRows = await tx.$queryRaw`
      SELECT "id" FROM "audit_logs"
      WHERE "action" = ${AuditAction.UPDATE_ROLE}
        AND "details"->>'context' = ${BOOTSTRAP_CONTEXT}
      LIMIT 1`;

    if (markerRows.length > 0) {
      throw new BootstrapCliError(
        `[assign-role] A previous bootstrap is recorded ('${BOOTSTRAP_CONTEXT}'), so this system is already initialised even though no SUPERADMIN assignment remains. Nothing was changed; inspect audit_logs for the bootstrapId before acting.`,
      );
    }

    const roles = await tx.userRole.findMany({
      where: { name: { in: [...BOOTSTRAP_ROLES] } },
      select: { id: true, name: true },
    });

    if (roles.length !== BOOTSTRAP_ROLES.length) {
      throw new BootstrapCliError(
        `[assign-role] Expected roles ${BOOTSTRAP_ROLES.join(', ')} were not found. Apply the role seed first (npm run seed:roles). Nothing was changed.`,
      );
    }

    const bootstrapId = randomUUID();
    const user = await tx.user.create({
      data: {
        email,
        password: passwordHash,
        isActive: true,
      },
    });

    await tx.userRoleAssignment.createMany({
      data: roles.map((role) => ({
        userId: user.id,
        roleId: role.id,
        assignedById: null,
      })),
    });

    // Direct create, not AuditService.log(): that method swallows its errors,
    // which would let the transaction commit an unaudited bootstrap.
    await tx.auditLog.create({
      data: {
        userId: null,
        action: AuditAction.UPDATE_ROLE,
        details: {
          context: BOOTSTRAP_CONTEXT,
          bootstrapId,
          targetUserId: user.id,
          targetUserEmail: user.email,
          roles: [...BOOTSTRAP_ROLES].sort(),
          accountCreated: true,
          actor: 'cli',
        },
      },
    });

    return {
      user,
      bootstrapId,
      roleNames: roles.map((role) => role.name).sort(),
    };
  });

  // Reached only once the transaction has committed.
  console.log(
    `Created account ${result.user.email} (${result.user.id}) with roles ${result.roleNames.join(', ')}.`,
  );
  console.log(
    `Audit context: ${BOOTSTRAP_CONTEXT} · bootstrapId: ${result.bootstrapId}`,
  );
  console.log('Sign in and change the password immediately.');
}

async function main() {
  const argv = process.argv.slice(2);

  if (isCreateModeInvocation(argv)) {
    await runCreateMode(argv);
    return;
  }

  if (process.argv.includes('--help')) {
    console.log(USAGE);
    return;
  }

  const dryRun = process.argv.includes('--dry-run');

  const email = resolveInput(
    'email',
    ['email'],
    'ROLE_BOOTSTRAP_EMAIL',
    normaliseEmail,
  );
  const roleName = resolveInput(
    'role',
    ['role'],
    'ROLE_BOOTSTRAP_ROLE',
    normaliseRole,
  );

  if (!email) {
    fail(
      '[assign-role] The account email must be supplied explicitly (--email or ROLE_BOOTSTRAP_EMAIL). Nothing was changed.',
    );
  }

  if (!roleName) {
    fail(
      '[assign-role] The role must be supplied explicitly (--role or ROLE_BOOTSTRAP_ROLE). Nothing was changed.',
    );
  }

  if (!Object.values(ROLE_NAMES).includes(roleName)) {
    fail(
      `[assign-role] Unknown role '${roleName}'. Expected one of: ${Object.values(ROLE_NAMES).join(', ')}. Nothing was changed.`,
    );
  }

  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    fail(`[assign-role] No account found for '${email}'. Nothing was changed.`);
  }

  if (user.deletedAt) {
    fail(`[assign-role] Account '${email}' is deleted. Nothing was changed.`);
  }

  const role = await prisma.userRole.findUnique({
    where: { name: roleName },
  });

  if (!role) {
    fail(
      `[assign-role] Role '${roleName}' does not exist. Apply the role seed first (npm run seed:roles). Nothing was changed.`,
    );
  }

  // `include: { role: true }` returns the whole related row, so
  // `assignment.role.name` reads the role name.
  const before = await prisma.userRoleAssignment.findMany({
    where: { userId: user.id },
    include: { role: true },
    orderBy: { assignedAt: 'asc' },
  });
  const beforeNames = before.map((assignment) => assignment.role.name);

  const alreadyAssigned = beforeNames.includes(role.name);
  const otherRoles = beforeNames.filter((name) => name !== role.name);

  if (
    alreadyAssigned &&
    !otherRoles.every((name) => beforeNames.includes(name))
  ) {
    fail('[assign-role] Internal invariant violated. Nothing was changed.');
  }

  if (dryRun) {
    console.log(
      alreadyAssigned
        ? `[dry-run] ${role.name} is already assigned to ${email}; nothing would change.`
        : `[dry-run] Would add ${role.name} to ${email}. Existing roles (${beforeNames.join(', ') || 'none'}) would be preserved.`,
    );
    return;
  }

  if (!alreadyAssigned) {
    await prisma.userRoleAssignment.create({
      data: {
        userId: user.id,
        roleId: role.id,
      },
    });
  }

  await AuditService.log({
    userId: user.id,
    action: AuditAction.UPDATE_ROLE,
    details: {
      context: 'owner_role_bootstrap',
      targetUserEmail: user.email,
      role: role.name,
      created: !alreadyAssigned,
      dryRun: false,
    },
  });

  const after = await prisma.userRoleAssignment.findMany({
    where: { userId: user.id },
    include: { role: true },
    orderBy: { assignedAt: 'asc' },
  });
  const afterNames = after.map((assignment) => assignment.role.name);

  const lostRoles = otherRoles.filter((name) => !afterNames.includes(name));
  if (lostRoles.length > 0) {
    throw new Error(
      `Bootstrap unexpectedly removed role(s) ${lostRoles.join(', ')} from ${email}. Investigate before continuing.`,
    );
  }

  console.log(
    `${alreadyAssigned ? 'Already assigned' : 'Assigned'} ${role.name} to ${email}.`,
  );
  console.log(`Roles now: ${afterNames.join(', ') || '(none)'}`);
}

main()
  .catch((error) => {
    console.error('[assign-role] Failed:', error.message);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
