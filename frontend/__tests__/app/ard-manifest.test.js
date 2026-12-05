import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The published Agentic Resource Discovery manifest.
 *
 * TOPOS exposes **no** agentic resources: no MCP server card, no A2A agent card,
 * no agent skills, no registry. The `entries` array is therefore empty, and that
 * emptiness is the honest content of this file — it states "this domain publishes
 * no agentic resources" rather than describing something that does not exist.
 * Adding an entry here without a real, reachable artifact behind it would be a
 * fabricated claim about the platform.
 *
 * The file is served from `public/.well-known/ard.json` at the path RFC 8615
 * reserves for documents any client may fetch without credentials. Before this
 * was wired up, the session gate in `proxy.js` answered that path with a 307 to
 * `/auth/login`, so a consumer received the sign-in HTML where it expected JSON
 * (Lighthouse reported: `Malformed JSON in manifest: Unexpected token '<'`).
 *
 * The assertions below mirror the ARD conformance checks so that the first real
 * entry added here is validated by CI rather than by a reader's memory.
 *
 * Not covered here, deliberately: `llms.txt` is **not** published. That is a
 * separate, still-open decision about the agentic surface — it is not required by
 * the ARD conformance path, and the Lighthouse `llms-txt` audit reports
 * `notApplicable` while no file exists. It is recorded here only so that the
 * audit's not-applicable status is not mistaken for a gap to fill: adding an
 * `llms.txt` is its own decision, with its own requirements (a Markdown file
 * carrying at least one H1), and is not part of this manifest's contract.
 */

const root = path.resolve(import.meta.dirname, "..", "..");
const manifestPath = path.join(root, "public", ".well-known", "ard.json");
const proxy = fs.readFileSync(path.join(root, "proxy.js"), "utf8");

/** The entry identifier form ARD mandates: `urn:air:<publisher>:<name>`. */
const URN_REGEX =
  /^urn:air:([a-zA-Z0-9.-]+)(?::([a-zA-Z0-9._:-]+))?:([a-zA-Z0-9._-]+)$/;

describe("the ARD manifest is published where consumers look", () => {
  it("exists at public/.well-known/ard.json", () => {
    expect(fs.existsSync(manifestPath)).toBe(true);
  });

  it("is valid JSON carrying an entries array", () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    expect(Array.isArray(manifest.entries)).toBe(true);
  });

  it("declares no agentic resource, because the platform has none", () => {
    // Not a placeholder to fill in. An entry requires a real artifact behind it
    // (an MCP server, an agent, a skill); inventing one would publish a claim
    // about the platform that nothing backs.
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

    expect(manifest.entries).toEqual([]);
  });
});

describe("every declared entry would satisfy the ARD entry schema", () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

  // A loop inside one test, not `it.each`: `it.each` over an empty array
  // registers no test at all, which Vitest reports as a failed suite. An empty
  // manifest is the current correct state, so it must pass — and the assertions
  // must still bite the moment an entry is added.
  it("validates each entry against the terms a manifest requires", () => {
    for (const entry of manifest.entries) {
      const label = entry.displayName ?? entry.identifier ?? "entry";

      expect(entry.identifier, `${label}: identifier is required`).toBeTruthy();
      expect(entry.identifier, `${label}: identifier form`).toMatch(URN_REGEX);
      expect(
        entry.displayName,
        `${label}: displayName is required`,
      ).toBeTruthy();
      expect(entry.type, `${label}: type is required`).toBeTruthy();

      // Exactly one of `url` / `data` — never both, never neither.
      const hasUrl = "url" in entry;
      const hasData = "data" in entry;
      expect(hasUrl !== hasData, `${label}: exactly one of url/data`).toBe(
        true,
      );

      if (entry.representativeQueries === undefined) continue;

      expect(
        Array.isArray(entry.representativeQueries),
        `${label}: representativeQueries must be an array`,
      ).toBe(true);
      expect(
        entry.representativeQueries.length,
        `${label}: 2 to 5 representativeQueries are recommended`,
      ).toBeGreaterThanOrEqual(2);
      expect(entry.representativeQueries.length).toBeLessThanOrEqual(5);
    }
  });
});

describe("the manifest is reachable without a session", () => {
  it("excludes /.well-known/ from the session gate", () => {
    // The regression this guards is silent: without the exclusion the file still
    // exists, but every request is answered with a redirect to `/auth/login`, so
    // consumers get HTML. Only this matcher keeps the file reachable.
    const matcher = proxy.slice(proxy.indexOf("matcher:"));
    expect(matcher).toMatch(/\\\.well-known\//);
  });

  it("keeps excluding the asset paths it already excluded", () => {
    const matcher = proxy.slice(proxy.indexOf("matcher:"));
    for (const kept of ["api", "_next/", "static/"]) {
      expect(matcher).toContain(kept);
    }
    // The authenticated prefixes must stay *out* of every allowlist.
    expect(matcher).not.toMatch(/superadmin|teacher|account|\/admin/);
  });
});
