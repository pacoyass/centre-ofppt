import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Encoding-integrity gate.
 *
 * A PowerShell 5.1 `Get-Content -Raw` -> `Set-Content -Encoding UTF8` round-trip
 * decodes a BOM-less UTF-8 file as Windows-1252 and re-encodes it, so every
 * non-ASCII character is encoded a second time and a BOM is prepended. Repeated
 * round-trips stack. The result still parses, lints, builds and passes every
 * behavioural test; it merely renders a corrupted multi-byte sequence where an
 * em dash was intended, so nothing but an explicit check like this one catches
 * it.
 *
 * Source files only: markdown is excluded on purpose, because write-ups of this
 * defect quote the corrupted byte sequences as examples. This file must not
 * contain them either — describe the pattern, never paste it.
 */

const root = process.cwd();
const SKIP = /[\\/](node_modules|\.next|\.git|dist|build|coverage)[\\/]/;
const EXTS = new Set([".js", ".jsx", ".mjs", ".cjs", ".css", ".json"]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (SKIP.test(p + path.sep)) continue;
    if (entry.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(entry.name).toLowerCase())) out.push(p);
  }
  return out;
}

// Built from escapes only, so this file can never match itself.
const MOJI =
  /[\u00c2\u00c3\u00c4\u00c5\u00e2][\u0080-\u00ff\u0152\u0153\u0160\u0161\u017d\u017e\u0192\u201a\u201e\u2026\u2020\u2021\u02c6\u2030\u2039\u203a\u20ac\u2122]/;

const files = walk(root);
const rel = (f) => path.relative(root, f);

describe("encoding integrity", () => {
  it("scans the whole source tree", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("ships no UTF-8 BOM", () => {
    const offenders = files
      .filter((f) => {
        const b = readFileSync(f);
        return b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
      })
      .map(rel);

    expect(offenders).toEqual([]);
  });

  it("contains no double-encoded (mojibake) text", () => {
    const offenders = files
      .filter((f) => MOJI.test(readFileSync(f, "utf8")))
      .map(rel);

    expect(offenders).toEqual([]);
  });
});
