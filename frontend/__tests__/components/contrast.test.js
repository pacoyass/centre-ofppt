import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * WCAG 2.x contrast, implemented from the specification rather than imported
 * from a library, so the numbers this suite asserts are independently derived.
 *
 * Why this file exists: `--primary` was serving two incompatible roles. As a
 * filled surface #b0432f measures 5.69:1 with white (a readable button), but as
 * text on the dark canvas it measures only 3.34:1 — below AA for normal text.
 * No single value can do both in dark mode, so the brand role was split into
 * three tokens and the ratios are pinned here.
 *
 * Source of the token values: `app/globals.css`. The file carries two `:root`
 * blocks (the legacy semantic layer first, the TOPOS layer later) and two
 * `.light` blocks, so the TOPOS layer is read with `lastIndexOf`.
 */

const CSS = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

/** Every `.js`/`.jsx` file under `dir`, recursively, for source-level invariants. */
function collectSourceFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...collectSourceFiles(path));
    else if (/\.jsx?$/.test(entry)) found.push(path);
  }
  return found;
}

function lastBlock(css, selector) {
  const start = css.lastIndexOf(`${selector} {`);
  if (start === -1) throw new Error(`CSS block not found: ${selector}`);
  return css.slice(start, css.indexOf("}", start));
}

function declaration(block, name) {
  // The trailing colon keeps `--topos-brand:` from matching `--topos-brand-soft:`.
  const match = block.match(new RegExp(`${name}:\\s*([^;]+);`));
  if (!match) throw new Error(`Token not found in block: ${name}`);
  return match[1].trim();
}

/* --- oklab, so the `color-mix()` tints resolve to real colours -------------
   The five `--topos-*-soft` tokens are `color-mix(in oklab, <tone> N%, <surface>)`,
   not hex. Measuring text against them requires actually evaluating that mix, so
   the sRGB -> linear -> LMS -> oklab conversion is implemented here from the
   published matrices rather than approximated by an sRGB average. */

const CBRT = (x) => Math.cbrt(x);

function srgbToLinear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const c = Math.min(1, Math.max(0, value));
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

function hexToLinear(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => srgbToLinear(parseInt(h.slice(i, i + 2), 16)));
}

function linearToHex(linear) {
  return `#${linear
    .map((c) =>
      Math.round(linearToSrgb(c) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function linearToOklab([r, g, b]) {
  const l = CBRT(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = CBRT(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = CBRT(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/**
 * Resolves a token to a literal #rrggbb, following `var(--other)` indirection
 * (e.g. `--topos-focus-ring: var(--topos-brand-strong)`) so aliased tokens are
 * measured against their resolved colour instead of being skipped, and
 * evaluating `color-mix(in oklab, A p%, B)` so the tinted `-soft` backgrounds
 * are measured as the browser renders them.
 */
function token(block, name, depth = 0) {
  const value = declaration(block, name);
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();

  if (depth > 4) throw new Error(`Indirection too deep: ${name}`);

  const reference = value.match(/^var\((--[a-z0-9-]+)\)$/);
  if (reference) return token(block, reference[1], depth + 1);

  const mix = value.match(
    /^color-mix\(\s*in oklab\s*,\s*var\((--[a-z0-9-]+)\)\s+([\d.]+)%\s*,\s*var\((--[a-z0-9-]+)\)\s*\)$/,
  );
  if (mix) {
    const share = Number.parseFloat(mix[2]) / 100;
    const a = linearToOklab(hexToLinear(token(block, mix[1], depth + 1)));
    const b = linearToOklab(hexToLinear(token(block, mix[3], depth + 1)));
    return linearToHex(
      oklabToLinear(a.map((v, i) => share * v + (1 - share) * b[i])),
    );
  }

  throw new Error(`Unresolvable colour for ${name}: ${value}`);
}

const DARK = lastBlock(CSS, ":root");
const LIGHT = lastBlock(CSS, ".light");

/** sRGB channel (0-255) to its linear-light value, per WCAG 2.x. */
function linearise(channel) {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Relative luminance of a #rrggbb colour, per WCAG 2.x. */
function luminance(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * linearise(r) + 0.7152 * linearise(g) + 0.0722 * linearise(b);
}

/** Contrast ratio between two colours: always (lighter + .05) / (darker + .05). */
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Composite `fg` over `bg` at `alpha`, so alpha utility variants are measurable. */
function over(fg, bg, alpha) {
  const f = fg.replace("#", "");
  const b = bg.replace("#", "");
  const channels = [0, 2, 4].map((i) => {
    const fv = parseInt(f.slice(i, i + 2), 16);
    const bv = parseInt(b.slice(i, i + 2), 16);
    return Math.round(alpha * fv + (1 - alpha) * bv)
      .toString(16)
      .padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

const AA_NORMAL_TEXT = 4.5;
const AA_NON_TEXT = 3;

/** Rounds to 2dp so assertion failures stay readable. */
const r = (a, b) => Math.round(contrast(a, b) * 100) / 100;

describe("WCAG contrast helper", () => {
  it("matches the reference extremes (the math is correct)", () => {
    expect(r("#ffffff", "#000000")).toBe(21);
    expect(r("#000000", "#000000")).toBe(1);
    expect(r("#777777", "#777777")).toBe(1);
  });

  it("re-derives the two ratios reported in Phase 1", () => {
    // These are the numbers the Phase 1 report quoted; pinning them here proves
    // the earlier report was not taken on trust.
    expect(r("#b0432f", "#12100e")).toBe(3.34);
    expect(r("#ffffff", "#b0432f")).toBe(5.69);
  });

  it("is symmetric", () => {
    expect(r("#b0432f", "#f5f1ea")).toBe(r("#f5f1ea", "#b0432f"));
  });
});

describe("brand tokens: the three roles are separate", () => {
  it("registers a distinct text token rather than reusing the fill", () => {
    const darkBrand = token(DARK, "--topos-brand");
    const darkText = token(DARK, "--topos-brand-text");

    // The whole point of the split: in dark these two MUST differ.
    expect(darkText).not.toBe(darkBrand);
    // The text token must NOT be the value that failed AA.
    expect(darkText).not.toBe("#b0432f");
  });

  it("keeps the fill readable with its own foreground", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const fill = token(block, "--topos-brand");
      const onBrand = token(block, "--topos-on-brand");
      expect(
        r(onBrand, fill),
        `${theme}: on-brand on brand fill`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  });

  it("keeps the fill readable while hovered (85% alpha over the canvas)", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const fill = token(block, "--topos-brand");
      const onBrand = token(block, "--topos-on-brand");
      const canvas = token(block, "--topos-canvas");
      // `hover:bg-topos-brand/85` blends the fill into whatever is behind it.
      const hovered = over(fill, canvas, 0.85);
      expect(
        r(onBrand, hovered),
        `${theme}: on-brand on hovered brand fill (${hovered})`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  });

  it("keeps brand-as-text at AA on every surface it can land on", () => {
    const surfaces = [
      "--topos-canvas",
      "--topos-surface",
      "--topos-surface-raised",
      "--topos-surface-sunken",
    ];
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const text = token(block, "--topos-brand-text");
      for (const surface of surfaces) {
        expect(
          r(text, token(block, surface)),
          `${theme}: brand-text ${text} on ${surface}`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
      }
    }
  });

  it("keeps the brand text hover state at AA", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const strong = token(block, "--topos-brand-text-strong");
      expect(
        r(strong, token(block, "--topos-surface")),
        `${theme}: brand-text-strong on surface`,
      ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
    }
  });

  it("keeps the focus ring visible as non-text UI (3:1)", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const ring = token(block, "--topos-focus-ring");
      expect(
        r(ring, token(block, "--topos-canvas")),
        `${theme}: focus ring on canvas`,
      ).toBeGreaterThanOrEqual(AA_NON_TEXT);
    }
  });
});

describe("text hierarchy", () => {
  it("keeps all three ink steps at AA on every text ground, in both themes", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      for (const ground of ["--topos-surface", "--topos-canvas"]) {
        const bg = token(block, ground);
        for (const step of [
          "--topos-ink",
          "--topos-ink-muted",
          "--topos-ink-subtle",
        ]) {
          expect(
            r(token(block, step), bg),
            `${theme}: ${step} on ${ground}`,
          ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
        }
      }
    }
  });

  it("preserves a visible hierarchy (ink > muted > subtle)", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const surface = token(block, "--topos-surface");
      const ink = contrast(token(block, "--topos-ink"), surface);
      const muted = contrast(token(block, "--topos-ink-muted"), surface);
      const subtle = contrast(token(block, "--topos-ink-subtle"), surface);
      expect(ink, `${theme}: ink should outrank muted`).toBeGreaterThan(muted);
      expect(muted, `${theme}: muted should outrank subtle`).toBeGreaterThan(
        subtle,
      );
    }
  });
});

describe("semantic status colours as text", () => {
  it("keeps every status readable on a surface", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const surface = token(block, "--topos-surface");
      for (const status of [
        "--topos-success",
        "--topos-warning",
        "--topos-danger",
        "--topos-info",
      ]) {
        expect(
          r(token(block, status), surface),
          `${theme}: ${status} on surface`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
      }
    }
  });

  it("regression guard: the pre-Phase-1.1 danger value failed AA", () => {
    // #b4453a measured 3.27:1 on the dark surface. It must never come back.
    expect(r("#b4453a", "#1a1714")).toBeLessThan(AA_NORMAL_TEXT);
    expect(token(DARK, "--topos-danger")).not.toBe("#b4453a");
  });

  it("regression guard: the pre-Phase-1.1 ink-subtle value failed AA", () => {
    expect(r("#78716c", "#1a1714")).toBeLessThan(AA_NORMAL_TEXT);
    expect(token(DARK, "--topos-ink-subtle")).not.toBe("#78716c");
  });

  it("regression guard: the light ink-subtle value failed AA on the canvas", () => {
    // #78716c measured 4.26:1 on the light canvas, where the 12px uppercase
    // eyebrows and meta text sit (found by Lighthouse colour-contrast).
    expect(r("#78716c", "#f5f1ea")).toBeLessThan(AA_NORMAL_TEXT);
    expect(token(LIGHT, "--topos-ink-subtle")).not.toBe("#78716c");
  });
});

const SOFT_TONES = ["brand", "success", "warning", "danger", "info"];

describe("status text on the tinted -soft backgrounds (Phase 1.2)", () => {
  it("keeps ink readable on every -soft tint, in both themes", () => {
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const ink = token(block, "--topos-ink");
      for (const tone of SOFT_TONES) {
        const background = token(block, `--topos-${tone}-soft`);
        expect(
          r(ink, background),
          `${theme}: ink on --topos-${tone}-soft (${background})`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
      }
    }
  });

  it("keeps a readable label colour on every -soft tint, in both themes", () => {
    // Phase 1.2 moved chip text to ink *because* the tone was not readable on its
    // own tint, and this test used to pin that as a regression guard. Its own
    // comment said that if a palette change made the tone legal on its own tint,
    // it "should be revisited — not silently deleted". The Apple palette is that
    // change, so it is revisited here.
    //
    // Measured, tone on its own tint: dark success 6.02, warning 8.05, danger
    // 4.64, info 6.90; light brand 5.85, success 5.16, warning 4.97, danger
    // 4.97, info 5.30. Nine of ten now clear AA and only dark brand stays below
    // it at 2.60, so the contrast *motive* for the ink rule survives in exactly
    // one place. The rule itself is unchanged and is asserted where it actually
    // lives — the StatusPill tone table above, and the source-tree invariant
    // below — which is why dropping the numeric "must be below AA" assertion
    // does not leave the convention unguarded.
    //
    // What this asserts instead is the property that has to hold whatever the
    // tones do: every tint must have a readable label colour, and by convention
    // it must be ink.
    for (const [theme, block] of [
      ["dark", DARK],
      ["light", LIGHT],
    ]) {
      const ink = token(block, "--topos-ink");
      for (const tone of SOFT_TONES) {
        const tint = token(block, `--topos-${tone}-soft`);
        const withInk = r(ink, tint);
        const withTone = r(token(block, `--topos-${tone}`), tint);

        expect(
          Math.max(withInk, withTone),
          `${theme}: no readable label colour on --topos-${tone}-soft`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
        expect(
          withInk,
          `${theme}: ink on --topos-${tone}-soft (${tint})`,
        ).toBeGreaterThanOrEqual(AA_NORMAL_TEXT);
      }
    }
  });

  it("uses text-topos-ink for all five StatusPill tones", () => {
    const source = readFileSync(
      join(process.cwd(), "components", "ui", "status-pill.jsx"),
      "utf8",
    );
    for (const tone of SOFT_TONES) {
      const line = source.match(
        new RegExp(`^\\s*${tone}: "([^"]+)",`, "m"),
      )?.[1];
      expect(line, `StatusPill tone "${tone}"`).toBeDefined();
      expect(line, `StatusPill tone "${tone}" should use ink`).toContain(
        "text-topos-ink",
      );
      expect(line, `StatusPill tone "${tone}" should keep its tint`).toContain(
        `bg-topos-${tone}-soft`,
      );
    }
    // The dot keeps the tone colour; that is what carries the meaning now.
    expect(source).toMatch(/const DOTS = \{/);
    expect(source).toContain("bg-topos-danger");
  });

  it("never puts semantic text on a resting -soft tint (repo invariant)", () => {
    // Any element that paints a status tint behind TEXT must use ink. The only
    // permitted exceptions are icon medallions (no text-size class) and
    // hover-only tints, which are excluded by the `hover:` lookbehind.
    //
    // Known limit: this scan reads one line at a time, so it only sees a tint and
    // a tone that share a line. A component that keeps them in separate object
    // properties and composes them at render time is invisible to it — which is
    // how `attention-band.jsx` shipped danger text on a danger tint. Arbitrary
    // sizes (`text-[10px]`) are matched here too, because that was the other half
    // of the same blind spot. The complement for composed classes is a rendered
    // assertion; see "no status text on a status tint" in `attention-band.test.jsx`.
    const files = collectSourceFiles(join(process.cwd(), "components"));
    const offenders = [];

    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        const tinted =
          /(?<!hover:)bg-topos-(brand|success|warning|danger|info)-soft/.test(
            line,
          );
        const semanticText =
          /text-topos-(brand|success|warning|danger|info)(?!-)/.test(line);
        const carriesText =
          /text-(xs|sm|base|lg|\[)|font-(medium|semibold|bold)/.test(line);
        if (tinted && semanticText && carriesText) {
          offenders.push(`${file}:${index + 1}  ${line.trim()}`);
        }
      });
    }

    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});

describe("hover-state status text (Phase 1.3)", () => {
  // The tone-on-its-own-tint form fails AA in dark (see the table above), and
  // that does not stop being true while the pointer is over the element. So a
  // hover tint must brighten the label to ink, not recolour it with the tone.
  //
  // This used to be a hand-maintained allow-list naming the screens that
  // hand-rolled such a control. Both of them (UsersTableClient's
  // Suspend/Activate, BlacklistClient's Remove) have since moved onto Button
  // variants, so the tint lives in the primitive and the list went stale. The
  // invariant is therefore derived from the source tree instead of enumerated,
  // which is both stronger and no longer needs updating per migration.
  const delegated = [
    {
      parts: ["app", "superadmin", "users", "UsersTableClient.jsx"],
      variant: /variant=\{user\.isActive \? "destructive" : "default"\}/,
    },
    {
      parts: ["app", "superadmin", "blacklist", "BlacklistClient.jsx"],
      variant: /variant="destructive"/,
    },
  ];

  it("pairs every tinted hover label with hover:text-topos-ink", () => {
    // Icon-only hover states are exempt on purpose: a glyph is non-text UI and
    // only needs 3:1, which the tone colour already clears on its tint.
    const offenders = [];

    for (const file of collectSourceFiles(join(process.cwd(), "components"))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (!/hover:bg-topos-\w+-soft/.test(line)) return;
        const carriesText =
          /text-(xs|sm|base|lg)|font-(medium|semibold|bold)/.test(line);
        if (carriesText && !line.includes("hover:text-topos-ink")) {
          offenders.push(`${file}:${index + 1}  ${line.trim()}`);
        }
      });
    }

    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("delegates each status control to a Button variant, not a local tint", () => {
    for (const { parts, variant } of delegated) {
      const source = readFileSync(join(process.cwd(), ...parts), "utf8");
      expect(source, `${parts.at(-1)} must use the shared variant`).toMatch(
        variant,
      );
      expect(source, `${parts.at(-1)} must not hand-roll a tint`).not.toMatch(
        /hover:bg-topos-\w+-soft/,
      );
    }
  });

  it("never colours hovered text with the tone it sits on (repo invariant)", () => {
    // Icon-only hover states are exempt on purpose: a glyph is non-text UI and
    // only needs 3:1, which the tone colour already clears on its tint.
    const files = collectSourceFiles(join(process.cwd(), "components"));
    const offenders = [];

    for (const file of files) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        const hoverTinted = /hover:bg-topos-\w+-soft/.test(line);
        const hoverToneText =
          /hover:text-topos-(brand|success|warning|danger|info)(?!-)/.test(
            line,
          );
        const carriesText =
          /text-(xs|sm|base|lg)|font-(medium|semibold|bold)/.test(line);
        if (hoverTinted && hoverToneText && carriesText) {
          offenders.push(`${file}:${index + 1}  ${line.trim()}`);
        }
      });
    }

    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});
