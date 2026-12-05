import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    // `prisma db seed` applies both seeds, in this order:
    //
    //   1. `seed-roles.js` — the A-1-h production-safe catalogue (roles,
    //      permissions, grants only; no user, no credential; create-only).
    //   2. `seed.js` — the local-development demo seed. It keeps its own
    //      guards and refuses to run when NODE_ENV === 'production' or when
    //      ALLOW_DEMO_SEED is not 'true', so wiring it here does not make it
    //      runnable in production.
    //
    // OWNER DECISION 2026-11-13: the owner explicitly asked for the demo seed
    // to be part of `db seed`, superseding the earlier A-1-h intent of
    // `seed-roles.js` alone as the default target. The override is deliberate:
    // seeding a development database with roles but without demo accounts
    // leaves the app unusable.
    //
    // Prisma ORM 7 expects `seed` to be ONE command, and it does not interpret
    // a shell. Both shapes were tried and both fail:
    //   - an array        → stringified with commas → `TypeError: e.trim is not
    //                       a function`
    //   - `a.js && b.js`  → handed to `node` as extra argv, so only the first
    //                       script runs while the CLI still prints "The seed
    //                       command has been executed" and exits 0 (verified
    //                       against 7.10.1 on Windows)
    // So the single command is a runner that starts both seeds in order.
    // `prisma/seed-all.js` spawns them as separate processes and prints an
    // explicit failure line; the CLI does surface the child's failure
    // ("Command failed with exit code 1"), so a refused demo seed fails
    // `prisma db seed` instead of reporting success with no accounts created.
    // `prisma/role-catalogue.js` is a library (exports only, no CLI entry) and
    // is already applied by `seed-roles.js`, so it is not a separate step.
    seed: 'node ./prisma/seed-all.js',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
