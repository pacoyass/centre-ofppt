import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Architecture guard: the server/client import boundary.
 *
 * `frontend/AGENTS.md` states two rules that were, until this test, only
 * convention: every DAL/DTO module carries `import "server-only"`, and no
 * client component reaches into that layer. Both are security properties —
 * the DAL is where tokens, cookies and raw backend payloads live — so they are
 * pinned here instead of being re-checked by hand on each review.
 *
 * The server-only set is discovered, not hard-coded: adding a new DAL/DTO
 * automatically puts it under protection, and moving a module between folders
 * cannot silently drop it out of the guard.
 */

const ROOT = process.cwd();
const CLIENT_DIRS = ["app", "components", "actions", "lib", "hooks"];
const SERVER_ONLY_MARKER = 'import "server-only"';
const IGNORED_DIRS = new Set(["node_modules", ".next", "__tests__", "public"]);

function listSourceFiles(directory) {
  const files = [];

  let entries;
  try {
    entries = readdirSync(directory);
  } catch {
    return files;
  }

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry)) continue;

    const fullPath = join(directory, entry);
    if (statSync(fullPath).isDirectory()) {
      files.push(...listSourceFiles(fullPath));
    } else if (/\.(js|jsx)$/.test(entry)) {
      files.push(fullPath);
    }
  }

  return files;
}

function readSource(file) {
  // A byte-order mark must never decide whether a file is inspected: a BOM at
  // the head of a client module would otherwise hide it from every check here.
  return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
}

function hasDirective(source, directive) {
  const head = source.replace(/^\uFEFF/, "").trimStart();
  return head.startsWith(`"${directive}"`) || head.startsWith(`'${directive}'`);
}

/** Import specifiers, both `import x from "y"` and bare `import "y"`. */
function importSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /\bfrom\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];

  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      specifiers.push(match[1]);
    }
  }

  return specifiers;
}

/** Resolves a specifier to an absolute source path, or null when not local. */
function resolveSpecifier(specifier, fromFile) {
  let base;

  if (specifier.startsWith("@/")) {
    base = join(ROOT, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    base = resolve(dirname(fromFile), specifier);
  } else {
    return null;
  }

  const candidates = [
    base,
    `${base}.js`,
    `${base}.jsx`,
    join(base, "index.js"),
    join(base, "index.jsx"),
  ];

  for (const candidate of candidates) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }

  return null;
}

function sourceFiles(area) {
  return listSourceFiles(join(ROOT, area));
}

function clientModules() {
  const modules = [];

  for (const area of CLIENT_DIRS) {
    for (const file of sourceFiles(area)) {
      if (hasDirective(readSource(file), "use client")) modules.push(file);
    }
  }

  return modules;
}

function serverOnlyModules() {
  const modules = [];

  for (const area of ["data-access", "lib"]) {
    for (const file of sourceFiles(area)) {
      if (readSource(file).includes(SERVER_ONLY_MARKER)) modules.push(file);
    }
  }

  return modules;
}

describe("architecture import boundaries", () => {
  it("scans both planes, so a silently empty sweep cannot pass", () => {
    // A boundary test that finds no files passes for the wrong reason. These
    // floors sit well below the real counts (70 client modules, 19 server-only
    // modules when this was written) and exist only to fail loudly if the scan
    // itself breaks: a moved folder, a changed extension, a bad filter.
    expect(clientModules().length).toBeGreaterThan(20);
    expect(serverOnlyModules().length).toBeGreaterThan(10);
  });

  it("marks every data-access module as server-only", () => {
    const missing = [];

    for (const file of sourceFiles("data-access")) {
      if (!readSource(file).includes(SERVER_ONLY_MARKER)) {
        missing.push(relative(ROOT, file));
      }
    }

    expect(missing).toEqual([]);
  });

  it("keeps the session and client-identity modules server-only", () => {
    // These two hold the token and the internal signing secret. They are the
    // modules whose accidental import into a client component would leak the
    // most, so they are asserted by name as well as by the sweep above.
    const required = ["lib/auth/session.js", "lib/security/client-identity.js"];

    for (const file of required) {
      expect(readSource(join(ROOT, file))).toContain(SERVER_ONLY_MARKER);
    }
  });

  it("prevents client components from importing server-only modules", () => {
    const forbidden = new Set(serverOnlyModules());
    const violations = [];

    for (const file of clientModules()) {
      const source = readSource(file);

      for (const specifier of importSpecifiers(source)) {
        const resolved = resolveSpecifier(specifier, file);
        if (resolved && forbidden.has(resolved)) {
          violations.push(`${relative(ROOT, file)} imports ${specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("prevents server actions from importing client components", () => {
    const clients = new Set(clientModules());
    const violations = [];

    for (const file of sourceFiles("actions")) {
      const source = readSource(file);
      if (!hasDirective(source, "use server")) continue;

      for (const specifier of importSpecifiers(source)) {
        const resolved = resolveSpecifier(specifier, file);
        if (resolved && clients.has(resolved)) {
          violations.push(`${relative(ROOT, file)} imports ${specifier}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
