#!/usr/bin/env node
/**
 * prisma/seed-all.js — the `prisma db seed` entrypoint.
 *
 * Prisma ORM 7 runs `migrations.seed` as ONE command and does not interpret a
 * shell, so `node a.js && node b.js` is handed to `node` as extra arguments and
 * only the first script runs while the CLI still reports success. This file is
 * that one command. It starts each seed as its own process so every seed keeps
 * its own guards, its own Prisma client and its own exit code.
 *
 * Order matters:
 *   1. seed-roles.js — roles, permissions and grants. Create-only, no account,
 *      no credential; safe in every environment (A-1-h).
 *   2. seed.js — local development demo accounts. It refuses to run when
 *      NODE_ENV === 'production' or when ALLOW_DEMO_SEED is not 'true', and
 *      that refusal is propagated here: a failed demo seed fails the command
 *      instead of reporting success with no accounts created.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const SEEDS = [
  { label: 'roles', file: 'seed-roles.js' },
  { label: 'demo', file: 'seed.js' },
];

for (const { label, file } of SEEDS) {
  const result = spawnSync(process.execPath, [path.join(here, file)], {
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    console.error(
      `[seed] The ${label} seed (${file}) failed with exit ${result.status}.`,
    );
    process.exitCode = result.status ?? 1;
    break;
  }
}
