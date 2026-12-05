import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Slice 6 — conformance gate for the `/auth` family and `/no-access`.
 *
 * The auth surfaces are the least-tested part of the product in UI terms and the
 * most consequential: this is where a visitor's trust is won or lost, and where a
 * keyboard user types a password. Nothing held them to the shared language, and
 * they had drifted furthest of anywhere in the tree — 58 reduced-opacity inks,
 * box-shadow-only focus, a crimson glow, and error text painted white on a
 * near-white background in the light theme.
 *
 * Source-level, like `screen-conformance.test.js` §F: these pin the *shape* so a
 * later edit cannot quietly reintroduce what was removed. Behaviour — including
 * the MFA recovery wiring — is covered by `__tests__/app/auth-login.test.jsx`.
 */

const root = process.cwd();
const read = (p) => readFileSync(path.join(root, p), "utf8");
const strip = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function collectJsx(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...collectJsx(full));
    else if (entry.endsWith(".jsx")) found.push(full);
  }
  return found;
}

const AUTH_FILES = collectJsx(path.join(root, "app", "auth")).map((f) =>
  path.relative(root, f).split(path.sep).join("/"),
);

describe("auth conformance — the file set is non-empty", () => {
  it("found the auth route files", () => {
    expect(AUTH_FILES.length).toBeGreaterThan(10);
    expect(AUTH_FILES).toContain("app/auth/login/UserLoginClient.jsx");
  });
});

describe.each(AUTH_FILES)("auth conformance — %s", (file) => {
  const source = read(file);
  const code = strip(source);

  it("never degrades an already-muted ink with an opacity step", () => {
    // `text-muted-foreground/20` … `/70` put labels, hints and helper lines far
    // below AA — and on the sign-in form the field labels themselves were at /30.
    expect(code).not.toMatch(/muted-foreground\/\d+/);
  });

  it("uses the AA-checked danger ink for error text", () => {
    // `text-destructive-foreground` is WHITE; on `bg-destructive/10` that is
    // white-on-near-white in the light theme.
    expect(code).not.toMatch(/text-destructive-foreground/);
    expect(code).not.toMatch(/\btext-destructive\b/);
  });

  it("carries no elevation or glow (§A.8 #4)", () => {
    expect(code).not.toMatch(/shadow-(sm|md|lg|xl|2xl|inner)\b/);
    expect(code).not.toMatch(/shadow-primary/);
  });

  it("uses no hardcoded colours or pixel width caps", () => {
    expect(code).not.toMatch(/\[#/);
    expect(code).not.toMatch(/max-w-\[\d+px\]/);
  });

  it("writes an ellipsis as a character, not three dots", () => {
    // Scoped to a single line and to one quoted string: `[^"]*` alone spans
    // lines and would match a `...` spread hundreds of lines later.
    expect(code).not.toMatch(/"[^"\n]*[a-zA-Z]\.\.\.[^"\n]*"/);
  });
});

describe("auth conformance — focus is visible in forced-colors", () => {
  it("no auth input relies on a ring alone", () => {
    // A `focus:ring-*` is a box-shadow: forced-colors does not paint it, so an
    // input that has `outline-none` plus only a ring has NO focus indicator in
    // Windows High Contrast. Seven inputs across three files were in that state.
    for (const file of AUTH_FILES) {
      const code = strip(read(file));
      expect(code, `${file} still has ring-only focus`).not.toMatch(
        /focus:ring-\d/,
      );
    }
  });

  it("paints the field focus ring with plain CSS on the focused element", () => {
    const login = strip(read("app/auth/login/UserLoginClient.jsx"));
    const css = read("app/globals.css");

    // The inner <input> is the real focus target and carries the hook class.
    expect(login).toContain("topos-auth-input");
    expect(login).toContain("topos-auth-field");

    // The ring is a plain-CSS rule, not a Tailwind utility, because the
    // utility form (`outline-style: var(--tw-outline-style)`) and an outline on
    // the *wrapper* both failed under forced-colors when measured in Chrome:
    // Tailwind's computed to `none`, and Chrome suppresses an author outline on
    // an ancestor that merely contains focus. Only the focused element keeps one.
    expect(css).toMatch(
      /\.topos-auth-input:focus-visible\s*\{[^}]*outline:\s*2px solid/,
    );
  });
});

describe("auth conformance — credential fields are fillable and labelled", () => {
  it("the teacher sign-in fields declare an autocomplete purpose", () => {
    const code = strip(read("app/auth/login/UserLoginClient.jsx"));
    expect(code).toContain('autoComplete="username"');
    expect(code).toContain('autoComplete="current-password"');
  });

  it("the password reveal control has an accessible name", () => {
    const code = strip(read("app/auth/login/UserLoginClient.jsx"));
    // Icon-only, and it reveals a password — an unlabelled control here tells a
    // screen reader nothing about a security-relevant affordance.
    expect(code).toContain(
      'aria-label={showPw ? "Hide password" : "Show password"}',
    );
    expect(code).toContain("aria-pressed={showPw}");
  });
});

describe("no-access keeps its contract", () => {
  const code = strip(read("app/no-access/page.jsx"));

  it("has no role gate and no role import", () => {
    // This page is the DESTINATION that ends the `/account/security` redirect
    // loop. A gate here recreates the loop it exists to break.
    expect(code).toContain("fetchUser");
    expect(code).not.toContain("requireRole");
    expect(code).not.toContain("ROLES");
    expect(code).not.toMatch(/from "@\/lib\/auth\/roles"/);
  });

  it("still redirects only the signed-out case", () => {
    const redirects = code.match(/redirect\(/g) ?? [];
    expect(redirects).toHaveLength(1);
    expect(code).toContain('redirect("/auth/login")');
  });

  it("composes the shared header and card", () => {
    expect(code).toContain("<PageHeader");
    expect(code).toContain("<Card");
    expect(code).not.toMatch(/<h1[\s>]/);
  });
});
