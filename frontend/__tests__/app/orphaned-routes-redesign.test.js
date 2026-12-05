import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Slice 9 — the two routes no slice ever claimed.
 *
 * ## Why source-level
 *
 * Both are **async Server Components** (`/account` awaits `fetchUser()` and
 * `requireRole`; `/auth/mfa-recovery-setup` awaits `fetchUser()` and `fetchPasskeys()`).
 * Rendering one in jsdom means awaiting the component and stubbing the whole
 * session/action layer, which would test the stub rather than the page. The repo
 * already pins this class of page by source in `auth-conformance.test.js` and
 * `import-wizard.test.js`, so this follows that precedent — and it is labelled as
 * source-level evidence, never as a rendered page.
 *
 * What source assertions *can* prove here is exactly the claim being made: that the
 * legacy vocabulary is gone and the established primitives are in use. What they
 * cannot prove is how it looks; that needs an authenticated session, which this
 * project has never had (see `ARCHITECTURE.md` §8).
 */

const root = process.cwd();
const strip = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

const read = (relative) =>
  strip(readFileSync(path.join(root, relative), "utf8"));

const ACCOUNT = "app/account/page.jsx";
const MFA = "app/auth/mfa-recovery-setup/page.jsx";

describe("/account — the student profile page, never in any slice", () => {
  const code = read(ACCOUNT);

  it("uses the shared header and card instead of a hand-rolled panel", () => {
    expect(code).toContain("<PageHeader");
    expect(code).toContain("<Card");
    // The legacy shell: a raw h1 plus `border border-border rounded-lg p-6` divs.
    expect(code).not.toMatch(/<h1[\s>]/);
    expect(code).not.toMatch(/rounded-lg/);
  });

  it("keeps the heading level the shell expects", () => {
    // `PageHeader` renders the page's single h1; a second one would break the
    // outline for a screen-reader user on every profile visit.
    const h1s = code.match(/<h1[\s>]/g) ?? [];
    expect(h1s).toHaveLength(0);
    expect(code).toContain("title=");
  });

  it("drops the legacy danger tint for the tokenised one", () => {
    expect(code).not.toMatch(/\bbg-destructive\/\d+/);
    expect(code).not.toMatch(/\bborder-destructive\/\d+/);
    expect(code).toMatch(/bg-topos-danger-soft|border-topos-danger/);
  });
});

describe("/auth/mfa-recovery-setup — listed in slice 6 scope, but only ellipses were fixed", () => {
  const code = read(MFA);

  it("has no decorative page ambience", () => {
    // The dark-mode-only grid at `rgba(255,255,255,0.025)` plus the blurred blob.
    expect(code).not.toMatch(/fixed inset-0/);
    expect(code).not.toMatch(/blur-\[/);
    expect(code).not.toMatch(/backgroundImage/);
  });

  it("uses the token surface, not the legacy primary fill", () => {
    expect(code).not.toMatch(/\bbg-background\b/);
    expect(code).not.toMatch(/\bbg-card\b/);
    expect(code).not.toMatch(/text-primary-foreground/);
    expect(code).not.toMatch(/group-transition-colors/);
  });

  it("sizes the viewport with dvh, not vh", () => {
    // `min-h-screen` is `100vh`, which is taller than the visible area on mobile
    // and pushes the only action off-screen behind the browser chrome.
    expect(code).not.toMatch(/min-h-screen/);
    expect(code).toMatch(/min-h-dvh|min-h-\[/);
  });

  it("keeps every behaviour the page had", () => {
    // The redirects and the two forms are the whole page; a restyle must not
    // touch them.
    expect(code).toContain("fetchUser()");
    expect(code).toContain("fetchPasskeys()");
    expect(code).toContain("mfaRecoveryPending");
    expect(code).toContain("<MfaAuthenticatorForm");
    expect(code).toContain("<MfaPasskeyForm");
  });

  it("keeps its metadata", () => {
    expect(code).toContain('title: "Recovery Setup"');
  });
});

describe("AdminUserRoleControls — the last admin control on the legacy vocabulary", () => {
  const code = read("app/admin/users/AdminUserRoleControls.jsx");

  it("uses tokens for the select and the role chips", () => {
    expect(code).not.toMatch(/\bbg-background\b/);
    expect(code).not.toMatch(/\bbg-muted\b/);
    expect(code).not.toMatch(/\bborder-border\b/);
    expect(code).not.toMatch(/\btext-foreground\b/);
    expect(code).toMatch(/bg-topos-surface/);
    expect(code).toMatch(/border-topos-line/);
  });

  it("keeps its forms, hidden ids and permission-independent shape", () => {
    // The component holds no policy of its own: `locked` and the narrowed role
    // lists arrive as props, and a restyle must not start deciding them.
    expect(code).toContain('name="userId"');
    expect(code).toContain('name="roleId"');
    expect(code).toContain("useActionState");
    expect(code).toContain("locked");
  });

  it("keeps the role select labelled and keyboard focus visible", () => {
    expect(code).toMatch(/htmlFor=\{`add-role-\$\{userId\}`\}/);
    expect(code).toMatch(/focus-visible:outline-2/);
  });
});
