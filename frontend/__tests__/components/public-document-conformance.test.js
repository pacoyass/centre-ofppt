import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The appeal page resolves the visitor locale server-side. Pinned to English here
// so these assertions keep testing the exact English wording the content freeze
// exists to protect; locale behaviour has its own suite in __tests__/lib/i18n.test.js.
vi.mock("@/lib/i18n/server", () => ({ readLocale: async () => "en" }));

/**
 * Slice 8 — conformance gate for the four public document pages.
 *
 * `/privacy`, `/terms`, `/threat-model` and `/appeal` are the pages a stranger
 * reads before trusting the product, and they were the last pages in the tree
 * still carrying the old design language: three copies of a `fixed inset-0`
 * "page ambience" (a `rgba(255,255,255,0.025)` grid that is invisible in the
 * light theme because it assumes a dark canvas, plus `blur-[100–150px]` blobs),
 * `text-muted-foreground/30–70` inks that put small text below AA, and
 * `text-destructive` on `bg-destructive/10` at 3.27:1.
 *
 * Source-level, in the style of `auth-conformance.test.js`: this pins the *shape*
 * so a later edit cannot quietly reintroduce what was removed. The content itself
 * — every policy sentence, control label and score — is pinned separately, by
 * rendering, in `__tests__/app/public-document-content-freeze.test.jsx`.
 */

const root = process.cwd();
const read = (p) => readFileSync(path.join(root, p), "utf8");
const strip = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const PAGES = {
  "app/privacy/page.jsx": "PrivacyPolicy",
  "app/terms/page.jsx": "Terms",
  "app/threat-model/page.jsx": "SecurityAudit",
  "app/appeal/page.jsx": "Appeal",
};

const SHELL = "components/public/DocumentPageShell.jsx";

describe("public document conformance — one frame, no page ambience", () => {
  it("every page renders the shared document shell and no own landmark", () => {
    for (const file of Object.keys(PAGES)) {
      const code = strip(read(file));
      expect(code, `${file} does not use the shell`).toContain(
        "<DocumentPageShell",
      );
      // `/privacy` and `/terms` each carried a copy of the ambience; a page that
      // builds its own frame again is how the copies drifted in the first place.
      expect(code, `${file} still builds its own layout`).not.toContain(
        "<WebsiteLayout",
      );
      expect(code, `${file} renders its own main landmark`).not.toMatch(
        /<main[\s>]/,
      );
    }
  });

  it("no page or the shell uses a fixed full-bleed overlay", () => {
    for (const file of [...Object.keys(PAGES), SHELL]) {
      const code = strip(read(file));
      expect(code, `${file} has fixed positioning`).not.toMatch(
        /fixed\s+inset-0/,
      );
      expect(code, `${file} blurs a decorative blob`).not.toMatch(/blur-\[/);
      expect(code, `${file} sets an inline background image`).not.toContain(
        "backgroundImage",
      );
    }
  });

  it("uses no colour literal anywhere in the four pages or the shell", () => {
    for (const file of [...Object.keys(PAGES), SHELL]) {
      const code = strip(read(file));
      expect(code, `${file} hardcodes rgba()`).not.toMatch(/rgba?\(/);
      // `(?<!&)` keeps numeric character references such as `&#10003;` — the
      // audit's check glyph — from reading as a hex colour.
      expect(code, `${file} hardcodes a hex colour`).not.toMatch(
        /(?<!&)#[0-9a-fA-F]{3,8}\b/,
      );
    }
  });
});

describe("public document conformance — ink is at token strength", () => {
  it("never degrades an already-muted ink with an opacity step", () => {
    for (const file of [...Object.keys(PAGES), SHELL]) {
      const code = strip(read(file));
      // The audit and the appeal notice carried `/30`, `/40`, `/50`, `/60` and
      // `/70` on body text; at those steps a 12–14px label fails AA outright.
      expect(code, `${file} degrades an ink`).not.toMatch(
        /(muted-foreground|topos-ink(?:-muted|-subtle)?)\/\d+/,
      );
      expect(code, `${file} degrades foreground`).not.toMatch(
        /text-foreground\/\d+/,
      );
    }
  });

  it("uses the AA-checked danger ink, not `--destructive`", () => {
    for (const file of [...Object.keys(PAGES), SHELL]) {
      const code = strip(read(file));
      // `--destructive` measures 3.27:1 on the surface; `--topos-danger` 4.88:1.
      expect(code, `${file} uses destructive`).not.toMatch(
        /\b(bg|text|border)-destructive\b/,
      );
    }
  });

  it("uses the shared surface tokens, not the legacy card aliases", () => {
    for (const file of [...Object.keys(PAGES), SHELL]) {
      const code = strip(read(file));
      expect(code, `${file} uses bg-card`).not.toMatch(/\bbg-card\b/);
      expect(code, `${file} uses a legacy ink`).not.toMatch(
        /\btext-foreground\b/,
      );
    }
  });
});

describe("public document conformance — the shell is the one implementation", () => {
  const shell = strip(read(SHELL));

  it("renders exactly one h1 and lets pages pass their own body", () => {
    const headings = shell.match(/<h1[\s>]/g) ?? [];
    expect(headings).toHaveLength(1);
    expect(shell).toContain("{children}");
    expect(shell).toContain("sections.map");
  });

  it("does not re-declare the navbar, the footer or the main landmark", () => {
    // Assert the element, not the exact opening tag: the shell legitimately gained
    // props (`lang`, `dir`, `headerLabels`) when the pages started translating, and
    // pinning `"<WebsiteLayout>"` made a correct change look like re-declaring the
    // frame. The property under test is "the shell renders the one WebsiteLayout".
    expect(shell).toContain("<WebsiteLayout");
    expect(shell).not.toMatch(/<main[\s>]/);
    expect(shell).not.toContain("<SiteHeader");
    expect(shell).not.toContain("<SiteFooter");
  });

  it("keeps the title block out of the banner role", () => {
    // A `<header>` here is not a banner in a browser (HTML-AAM scopes it inside
    // `<main>`), but `dom-accessibility-api` maps every `<header>` to `banner`,
    // which made every page using this shell report a second navbar.
    expect(shell).not.toMatch(/<header[\s>]/);
  });
});

describe("public document conformance — page-level contracts", () => {
  it("`/appeal` no longer ships a client bundle it does not need", () => {
    // Comments are stripped first: this file's own doc block explains that it
    // *used to* be a client component, and matching that prose would make the
    // guard fail on its own explanation.
    const code = strip(read("app/appeal/page.jsx"));
    // It has no state, no handler and no data; `"use client"` only dragged the
    // page frame into the client bundle.
    expect(code).not.toContain('"use client"');
    expect(code).not.toMatch(/\buseState\b|\buseEffect\b|\bonClick\b/);
  });

  it("`/appeal` keeps the danger tone it earns, and its one way out", () => {
    const code = strip(read("app/appeal/page.jsx"));
    expect(code).toContain("bg-topos-danger-soft");
    expect(code).toContain("text-topos-danger");
    expect(code).toContain('href="/"');
    // The `min-h-full` splash did not fill anything: a percentage height inside
    // a flex item whose height is not definite resolves to auto.
    expect(code).not.toContain("min-h-full");
  });

  it("the audit keeps its unmet control visible and its tone honest", () => {
    const code = strip(read("app/threat-model/page.jsx"));
    expect(code).toContain("line-through");
    expect(code).toContain("Automated security incident response");
    expect(code).toContain("pass: false");
    // Success/danger are the only status tones; the page must not invent a
    // colour per row.
    expect(code).not.toMatch(/\bbg-green|\bbg-red|\bbg-emerald|\bbg-rose/);
  });

  it("the public route allow-list is untouched", () => {
    // Slice 8 restyled four of the five public routes; it added none and removed
    // none. A sixth entry here would mean routing changed, which was out of scope.
    const proxy = read("proxy.js");
    const match = proxy.match(/const publicRoutes = \[([^\]]*)\]/);
    expect(match).not.toBeNull();
    const routes = match[1]
      .split(",")
      .map((entry) => entry.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
    expect(routes).toEqual([
      "/",
      "/privacy",
      "/terms",
      "/threat-model",
      "/appeal",
    ]);
  });

  it("the dev-only primitives page stays out of production", () => {
    // It is the one audited place where colour literals are allowed, which is
    // only safe because it 404s outside development. Guards that rely on that
    // assumption check it here.
    const code = strip(read("app/design/primitives/page.jsx"));
    expect(code).toContain('process.env.NODE_ENV === "production"');
    expect(code).toContain("notFound()");
    expect(code).toContain("index: false");
  });

  it("`/no-access` gains no sign-out control", () => {
    // Owner decision, briefed twice and still open: this page is a routing dead
    // end, and signing the account out of it would be a product change, not a
    // redesign. Its other contracts (no role gate, one redirect, keeps
    // `PageHeader` + `Card`) are pinned in `auth-conformance.test.js`.
    const code = strip(read("app/no-access/page.jsx"));
    expect(code).not.toMatch(/sign\s?out/i);
    expect(code).not.toMatch(/\blogout\b/i);
    expect(code).not.toMatch(/<button[\s>]/);
  });

  it("`/no-access` stays on token ink and the shared surface", () => {
    const code = strip(read("app/no-access/page.jsx"));
    expect(code).toContain("<PageHeader");
    expect(code).toContain("<Card");
    expect(code).not.toMatch(/muted-foreground\/\d+/);
    expect(code).not.toMatch(/\b(bg|text|border)-destructive\b/);
  });
});
