import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The application must not depend on a global that only exists in development.
 *
 * `core/config/prisma.js` ends with:
 *
 *   if (process.env.NODE_ENV !== 'production') globalThis.prisma = prisma;
 *
 * so in development a file can reference the bare identifier `prisma` and it
 * resolves - through the global, not through anything that file imported. In
 * production that line does not run, the identifier is unbound, and the failure
 * surfaces as a ReferenceError at the moment it is used.
 *
 * That is how the built image died seconds after it started listening:
 * `cleanupExpiredImportBatches` had `db = prisma` as a **default parameter**,
 * `startImportCleanupTask()` calls it with no arguments from the `app.listen`
 * callback, and a throw inside an `async` function's parameter binding becomes a
 * rejected promise - unhandled, since the call is fire-and-forget. The process
 * shut down. Nothing in this suite could see it: every test runs with the global
 * in place.
 *
 * The mock below removes the global by construction, so these tests describe
 * production rather than the machine they run on. `prisma` is mocked as an empty
 * object rather than a working double: the point is that the parameter binding
 * resolves at all, and the function's own `try` handles everything after it.
 */
vi.mock('../core/config/prisma.js', () => ({ default: {} }));
vi.mock('../core/utils/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const { cleanupExpiredImportBatches, startImportCleanupTask } = await import(
  '../modules/academics/services/import.service.js'
);

/** A file store that touches nothing: the sweep is not what is under test. */
const inertStore = {
  remove: async () => {},
  sweep: async () => 0,
};

beforeEach(() => {
  // Belt and braces: even if some other module ever sets it, this test describes
  // a process where it is absent.
  delete globalThis.prisma;
});

describe('the import cleanup does not need a development-only global', () => {
  it('resolves when called with no db, as the boot path calls it', async () => {
    // With `db = prisma` this rejected with "prisma is not defined" and took the
    // process down. It must resolve, whatever the sweep then manages to do.
    await expect(
      cleanupExpiredImportBatches({ files: inertStore }),
    ).resolves.toEqual({ expiredCount: 0, deletedFiles: 0 });
  });

  it('resolves when every argument is left to its default', async () => {
    // `startImportCleanupTask` calls the sweep with nothing at all, which is the
    // exact shape that failed.
    await expect(cleanupExpiredImportBatches()).resolves.toEqual({
      expiredCount: 0,
      deletedFiles: 0,
    });
  });

  it('does not report the missing global as an unhandled rejection', async () => {
    const seen = [];
    const record = (reason) => seen.push(reason);
    process.on('unhandledRejection', record);

    try {
      // Fire-and-forget, exactly as `startImportCleanupTask` does it.
      startImportCleanupTask(60_000, () => cleanupExpiredImportBatches());
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      process.removeListener('unhandledRejection', record);
    }

    expect(seen).toEqual([]);
  });
});

describe('no module depends on the development global', () => {
  const SRC = path.resolve(import.meta.dirname, '..');
  const PRISMA_CONFIG = 'core/config/prisma.js';

  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return entry.name === '__tests__' ? [] : walk(full);
      }
      return entry.name.endsWith('.js') ? [full] : [];
    });

  /**
   * Comments and string literals are stripped before scanning: several files
   * describe `globalThis.prisma` in prose, and every file that imports the
   * client mentions it as `'.../prisma.js'`. Neither is a reference.
   */
  const code = (file) =>
    fs
      .readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/'[^']*'/g, "''")
      .replace(/"[^"]*"/g, '""');

  /** Every source file, minus the one that legitimately owns the global. */
  const sources = () =>
    walk(SRC)
      .filter(
        (file) =>
          path.relative(SRC, file).split(path.sep).join('/') !== PRISMA_CONFIG,
      )
      .map((file) => ({
        relative: path.relative(SRC, file).split(path.sep).join('/'),
        source: code(file),
      }));

  it('never binds a default value to the bare identifier', () => {
    // The precise shape of the bug: `db = prisma,` in a destructured parameter,
    // on a file whose import is named something else. Narrow on purpose - an
    // assignment such as `const x = prisma.enrollment` is a bound reference and
    // must not be reported, or the rail becomes noise nobody reads.
    const offenders = sources()
      .filter(({ source }) => /=\s*prisma\s*[,}]/.test(source))
      .map(({ relative }) => relative);

    expect(offenders).toEqual([]);
  });

  it('never touches a prisma member without a binding for it', () => {
    // A member access on an unbound identifier fails the same way, one line
    // later. A file must either import the client as `prisma` (most do) or take
    // it as a parameter (`rbac-assertion.js`, `role-assignment-loader.js`).
    const offenders = sources()
      .filter(({ source }) => {
        if (!/(?<![\w.$])prisma\s*\./.test(source)) return false;

        const importsAsPrisma = /import\s+prisma\s+from/.test(source);
        const takenAsParameter = /[(,]\s*prisma\s*[,)]/.test(source);

        return !importsAsPrisma && !takenAsParameter;
      })
      .map(({ relative }) => relative);

    expect(offenders).toEqual([]);
  });
});
