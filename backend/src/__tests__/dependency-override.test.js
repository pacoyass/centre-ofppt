import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The pinned `effect` override under `@prisma/config`.
 *
 * `effect` 3.20.0 carries GHSA-7589-6fvf-x4pw (ReDoS in `Schema.TemplateLiteral`),
 * fixed in 3.22.1. It reaches the audited production tree through a peer edge that
 * is easy to miss: `@prisma/client` — a production dependency — declares `prisma`
 * as an **optional peer**, so npm promotes the whole
 * `prisma -> @prisma/config -> effect` chain into the tree that
 * `npm audit --omit=dev` inspects, even though `prisma` itself is only a
 * devDependency. Following `dependencies` edges alone therefore reports the chain as
 * dev-only, which it is not.
 *
 * `@prisma/config` pins `effect` to exactly `3.20.0` and no newer 7.x release exists
 * that lifts it, so a nested override is the narrow fix. These assertions pin the
 * four things that make the override safe, because each can regress silently:
 * the patched floor, a single resolved copy, the collaborative range, and an
 * unchanged Prisma major.
 */
const MANIFEST = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
);
const LOCKFILE = JSON.parse(
  readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'),
);

/** The first version that carries the fix for GHSA-7589-6fvf-x4pw. */
const PATCHED_EFFECT_FLOOR = [3, 22, 1];

function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

const parseVersion = (value) =>
  String(value)
    .split('.')
    .map((part) => Number.parseInt(part, 10));

const packages = LOCKFILE.packages ?? {};
const effectEntries = Object.keys(packages).filter((key) =>
  /(^|\/)node_modules\/effect$/.test(key),
);

describe('the effect override under @prisma/config', () => {
  it('is declared narrowly, nested under @prisma/config', () => {
    // Scoped to one package on purpose: a top-level `effect` override would also
    // rewrite copies pulled in by unrelated packages.
    expect(MANIFEST.overrides).toEqual({
      '@prisma/config': { effect: '3.22.6' },
    });
  });

  it('resolves effect at or above the patched floor', () => {
    expect(effectEntries.length).toBeGreaterThan(0);
    for (const key of effectEntries) {
      const resolved = parseVersion(packages[key].version);
      expect(
        compareVersions(resolved, PATCHED_EFFECT_FLOOR),
        `${key} resolved to ${packages[key].version}, below the patched floor`,
      ).toBeGreaterThanOrEqual(0);
    }
  });

  it('leaves exactly one resolved copy, so nothing keeps the vulnerable build', () => {
    // A second, nested copy would satisfy @prisma/config's exact pin and silently
    // reintroduce the advisory while the override looked applied.
    expect(effectEntries).toEqual(['node_modules/effect']);
    expect(packages['node_modules/effect'].version).toBe('3.22.6');
  });

  it('maps @prisma/config onto that single copy', () => {
    const config = packages['node_modules/@prisma/config'];
    expect(config).toBeDefined();
    // The manifest still pins the vulnerable exact version; the override is what
    // replaces it, so pinning both sides keeps the intent legible.
    expect(config.dependencies.effect).toBe('3.20.0');
    expect(packages['node_modules/effect'].version).not.toBe(
      config.dependencies.effect,
    );
  });

  it('keeps Prisma on the 7.x major the driver adapters require', () => {
    // npm's own suggested "fix" is a downgrade to 6.12.0, which breaks the Prisma 7
    // driver-adapter setup. This guard fails loudly if that ever lands.
    for (const name of ['prisma', '@prisma/client', '@prisma/config']) {
      const entry = packages[`node_modules/${name}`];
      expect(entry, `${name} missing from the lockfile`).toBeDefined();
      expect(entry.version.startsWith('7.')).toBe(true);
    }
  });
});
