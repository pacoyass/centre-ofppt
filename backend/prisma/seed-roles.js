#!/usr/bin/env node
/**
 * prisma/seed-roles.js — A-1-h production-safe role seed.
 *
 * Creates the system roles, permissions and role-permission grants that the
 * application needs. It exists because prisma/seed.js is demo-only: it throws
 * in production and requires ALLOW_DEMO_SEED=true.
 *
 * Guarantees:
 *   - runs in any environment, including production (no ALLOW_DEMO_SEED, no
 *     NODE_ENV exception);
 *   - creates NO users, NO credentials, NO sessions and NO assignments;
 *   - never updates or deletes an existing role, permission or grant, so role
 *     ids, existing grants and every user-role assignment are preserved;
 *   - idempotent: a second run creates nothing;
 *   - fails closed: a missing DATABASE_URL, an unknown flag, a missing role or
 *     a permission outside the catalogue aborts with a non-zero exit code
 *     before any partial grant rewrite.
 *
 * Usage:
 *   node prisma/seed-roles.js             # apply
 *   node prisma/seed-roles.js --dry-run   # report what is missing, write nothing
 *   npm run seed:roles
 *
 * This seed does not grant any role to any account. Promoting the operator
 * account is a separate, explicit command: `npm run role:assign`.
 * See docs/architecture/a1h_role_seed_bootstrap.md.
 */

import 'dotenv/config';

const ALLOWED_FLAGS = new Set(['--dry-run', '--help']);

const args = process.argv.slice(2);
const unknown = args.filter((arg) => !ALLOWED_FLAGS.has(arg));

if (args.includes('--help')) {
  console.log(
    [
      'Production-safe role seed (A-1-h).',
      '',
      '  node prisma/seed-roles.js             apply',
      '  node prisma/seed-roles.js --dry-run   report only, write nothing',
      '',
      'Creates roles, permissions and role-permission grants. It never creates',
      'users or credentials and never modifies existing rows.',
    ].join('\n'),
  );
  process.exit(0);
}

if (unknown.length > 0) {
  console.error(
    `[seed:roles] Unknown argument(s): ${unknown.join(', ')}. Nothing was changed.`,
  );
  process.exit(2);
}

if (!process.env.DATABASE_URL) {
  console.error('[seed:roles] DATABASE_URL is not set. Nothing was changed.');
  process.exit(1);
}

const dryRun = args.includes('--dry-run');

// Prisma ORM 7 client (`src/core/config/prisma.js`).
const { default: prisma } = await import('../src/core/config/prisma.js');
const { seedRoleCatalogue } = await import('./role-catalogue.js');

function describe(summary) {
  const { roles, permissions, grants } = summary;

  console.log(
    `[seed:roles] Mode: ${summary.dryRun ? 'dry run (no writes)' : 'apply'}`,
  );
  console.log(
    `[seed:roles] Roles:       ${roles.created.length} to create, ${roles.existing.length} already present, ${roles.updated.length} description(s) refreshed`,
  );
  console.log(
    `[seed:roles] Permissions: ${permissions.created.length} to create, ${permissions.existing.length} already present`,
  );
  console.log(
    `[seed:roles] Grants:      ${grants.created.length} to create, ${grants.existing.length} already present`,
  );

  for (const name of roles.created) console.log(`  + role ${name}`);
  for (const name of roles.updated) console.log(`  ~ role description ${name}`);
  for (const name of permissions.created) console.log(`  + permission ${name}`);
  for (const name of grants.created) console.log(`  + grant ${name}`);
}

try {
  const summary = await seedRoleCatalogue(prisma, {
    dryRun,
    log: (message) => console.log(message),
  });

  describe(summary);

  if (dryRun) {
    console.log('[seed:roles] Dry run complete — no changes were written.');
  } else if (
    summary.roles.created.length === 0 &&
    summary.roles.updated.length === 0 &&
    summary.permissions.created.length === 0 &&
    summary.grants.created.length === 0
  ) {
    console.log(
      '[seed:roles] Nothing to do — the catalogue is already applied.',
    );
  } else {
    console.log(
      '[seed:roles] Catalogue applied. No account was created or modified.',
    );
  }
} catch (error) {
  console.error(`[seed:roles] Failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
