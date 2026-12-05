import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Slice 9 — one tree-wide guard, replacing the per-directory habit that caused the
 * gap it closes.
 *
 * ## Why this file exists
 *
 * Slices 2–8 each wrote a conformance test that scanned **its own directory**. That
 * is why every slice could report "no degraded ink" while the product still had it:
 * `components/ui/error-state.jsx` and `components/ui/loading-state.jsx` were never
 * inside any slice's scan, yet they render the error and loading boundary of all
 * four roles. A rule scoped to the thing you just changed cannot find the thing you
 * forgot.
 *
 * ## What this guard does and does not ban — read before editing
 *
 * It bans only patterns that are defects **wherever they appear**, so it needs no
 * per-page carve-outs:
 *
 *   1. **Reduced-alpha ink** — `muted-foreground/50`, `topos-ink-muted/40`, … A
 *      muted token at 50% composites to ~2.8:1 on the canvas; at 60%, ~3.5:1. Both
 *      are under the 4.5:1 floor. There is no legitimate instance.
 *   2. **`text-destructive` / `text-destructive-foreground`** — `--destructive` is
 *      3.27:1 on the surface, and its `-foreground` is white, which paints
 *      white-on-near-white in the light theme. `--topos-danger` is the AA-checked
 *      ink. Tinted *surfaces* (`bg-destructive/10`, `border-destructive/40`) stay
 *      allowed: they are not ink.
 *   3. **An inline colour literal in a `style` attribute** — a hardcoded `rgba(…)`
 *      or hex cannot follow the theme, so it is wrong in one of the two themes by
 *      construction.
 *   4. **The legacy page-ambience signature: `fixed inset-0` *together with*
 *      `pointer-events-none`** — a decorative full-bleed overlay that is invisible
 *      in the light theme and paints a grid from `rgba(255,255,255,…)`.
 *
 * Deliberately **not** banned, because they are legitimate:
 *
 *   - `fixed inset-0` on its own. `components/ui/dialog.jsx` and the import
 *     confirmation are real modals and must be able to cover the viewport. Only the
 *     `pointer-events-none` pairing — a decorative, non-interactive overlay — is the
 *     ambience signature.
 *   - `bg-card`, `border-border`, `text-foreground`, `bg-muted`, `bg-background`,
 *     `bg-primary`. These are *older names* for the same Ink & Bone values
 *     (`globals.css` remaps every one of them onto a `--topos-*` token). Renaming
 *     them is churn, not a fix, and banning them would flag most of the tree.
 *   - `blur-[…]`, `rounded-xl`, `rounded-3xl`, `transition-all`, `animate-in` — the
 *     audit found examples, but none of these is a defect wherever it appears (a
 *     backdrop blur on a modal is legitimate). They are fixed where the audit named
 *     them and recorded as remaining debt, not enforced globally.
 *   - `bg-black/40` in `AvatarUpload` — a scrim drawn over a user-supplied photo. It
 *     must darken the image in both themes, and it is a class rather than an inline
 *     literal, so rule 3 does not see it either.
 *
 * ## Exemptions
 *
 * Exactly one, and the guard fails if it ever stops being justified:
 *   `app/design/primitives/page.jsx` — the dev-only page whose purpose is to display
 *   primitives in every state. It 404s in production (`notFound()` +
 *   `robots: noindex`). It currently satisfies all four rules anyway; it is listed
 *   so that a future primitive demo cannot fail a rule it exists to document.
 */

const root = process.cwd();
const appDir = path.join(root, "app");
const componentsDir = path.join(root, "components");

/** The one documented exemption. Keep this list short and justified. */
const EXEMPT = new Set(["app/design/primitives/page.jsx"]);

/** Comments are stripped: a doc comment must not satisfy, or trip, a rule. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

function collect(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...collect(full));
    } else if (/\.(jsx|js)$/.test(entry) && !/\.test\./.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

const FILES = [...collect(appDir), ...collect(componentsDir)]
  .map((file) => path.relative(root, file).split(path.sep).join("/"))
  .filter((file) => !EXEMPT.has(file))
  .sort();

const SOURCES = new Map(
  FILES.map((file) => [
    file,
    stripComments(readFileSync(path.join(root, file), "utf8")),
  ]),
);

/** Reports `file:line` for every match, the format the guidelines ask for. */
function find(pattern) {
  const hits = [];
  for (const [file, code] of SOURCES) {
    const lines = code.split("\n");
    lines.forEach((line, index) => {
      const re = new RegExp(pattern.source, pattern.flags);
      if (re.test(line)) hits.push(`${file}:${index + 1}`);
    });
  }
  return hits;
}

const DEGRADED_INK =
  /(muted-foreground|topos-ink(?:-muted|-subtle)?|text-foreground)\/\d+/;
const AA_FAILING_DANGER = /\btext-destructive(-foreground)?\b/;
const INLINE_COLOUR = /style=\{\{[^}]*(?:rgba?\(|#[0-9a-fA-F]{3,8})/;
const AMBIENCE =
  /(?:fixed inset-0[^"'`]*pointer-events-none|pointer-events-none[^"'`]*fixed inset-0)/;

describe("tree-wide conformance — the file set is real", () => {
  it("scans the whole application, not one slice", () => {
    expect(FILES.length).toBeGreaterThan(150);
    // The two files whose absence from every previous slice's scan caused this.
    expect(FILES).toContain("components/ui/loading-state.jsx");
    expect(FILES).toContain("components/ui/error-state.jsx");
    // Each role's boundary is in the set.
    for (const boundary of [
      "app/error.jsx",
      "app/auth/error.jsx",
      "app/account/error.jsx",
      "app/teacher/error.jsx",
      "app/admin/error.jsx",
      "app/superadmin/error.jsx",
    ]) {
      expect(FILES).toContain(boundary);
    }
  });

  it("keeps its exemption list to the one documented dev-only page", () => {
    expect([...EXEMPT]).toEqual(["app/design/primitives/page.jsx"]);
    // The exemption is only defensible while the page stays out of production.
    const primitives = readFileSync(
      path.join(root, "app/design/primitives/page.jsx"),
      "utf8",
    );
    expect(primitives).toContain('process.env.NODE_ENV === "production"');
    expect(primitives).toContain("notFound()");
  });
});

describe("tree-wide conformance — no reduced-alpha ink anywhere", () => {
  it("finds none", () => {
    // A muted token at /50 is ~2.8:1 on the canvas; at /60, ~3.5:1. Neither is
    // readable small text, and every previous slice removed its own instances.
    expect(find(DEGRADED_INK)).toEqual([]);
  });
});

describe("tree-wide conformance — danger is the AA-checked ink", () => {
  it("uses no `text-destructive`", () => {
    expect(find(AA_FAILING_DANGER)).toEqual([]);
  });

  it("still allows a tinted danger surface", () => {
    // The rule above is about ink. A tint is a surface, and it is used on real
    // error panels; if this ever became zero the rule would have over-reached.
    const withTints = [...SOURCES.values()].filter((code) =>
      /\bbg-destructive\/\d+/.test(code),
    );
    expect(withTints.length).toBeGreaterThan(0);
  });
});

describe("tree-wide conformance — no inline colour literals", () => {
  it("finds none in a style attribute", () => {
    // A literal cannot follow the theme: it is wrong in one of the two themes by
    // construction, which is exactly what the removed page ambience was.
    expect(find(INLINE_COLOUR)).toEqual([]);
  });
});

describe("tree-wide conformance — no decorative full-bleed ambience", () => {
  it("finds no `fixed inset-0` paired with `pointer-events-none`", () => {
    expect(find(AMBIENCE)).toEqual([]);
  });

  it("still allows a real modal to cover the viewport", () => {
    // The precision that makes this rule safe: a dialog needs `fixed inset-0` and
    // must keep it. If this became zero the rule would be banning dialogs.
    const dialogs = [...SOURCES.entries()].filter(([, code]) =>
      /fixed inset-0/.test(code),
    );
    expect(dialogs.length).toBeGreaterThan(0);
    for (const [file, code] of dialogs) {
      expect(code, file).not.toMatch(/pointer-events-none/);
    }
  });
});
