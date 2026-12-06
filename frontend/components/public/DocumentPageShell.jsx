import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import { cn } from "@/lib/utils";

/**
 * The shared frame for a public document page: `/privacy`, `/terms`,
 * `/threat-model` and `/appeal`.
 *
 * ## Why this exists
 *
 * The four pages carried their own page-level chrome, and `/privacy` and
 * `/terms` carried **byte-identical** copies of a "page ambience" block: a
 * `fixed inset-0` overlay painting a grid from hardcoded
 * `rgba(255, 255, 255, 0.025)` — invisible in the light theme, because it assumes
 * a dark canvas — plus a `blur-[120–150px]` primary-tinted blob. With two copies,
 * any change to that chrome had to be made twice and could drift; the copies had
 * already diverged in blob size, position and tint.
 *
 * The ambience is gone rather than duplicated twice more. These are documents a
 * reader comes to for obligations, dates and disclosures, so the layout serves
 * legibility: a measured column, a real heading hierarchy, and ink at full token
 * strength instead of the `text-muted-foreground/40–70` the pages used — a range
 * that drops small text below AA.
 *
 * ## Content is passed in, never composed here
 *
 * `sections`, `intro` and `children` arrive from the page. This component renders
 * what it is given and **never rewrites, truncates or summarises it** — the text
 * of a policy, a term or a security disclosure is the document, and a
 * presentation layer has no business editing it. `lastUpdated` is likewise
 * rendered verbatim.
 *
 * Two content modes, because the documents are shaped differently:
 *   `sections` — prose documents, one `h2` plus one paragraph per entry.
 *   `children` — reports and notices that need their own structure (the security
 *                audit's card grids, the appeal notice).
 *
 * ## Structure
 *
 * `WebsiteLayout` supplies the navbar, the single `<main id="main">` landmark and
 * the footer, so a page does not re-declare any of them. The document itself
 * keeps exactly one `h1`, and one `h2` per section.
 *
 * The title block is a `<div>`, not a `<header>`, on purpose. HTML-AAM gives
 * `<header>` the `banner` role only when it is *not* nested in
 * `article`/`aside`/`main`/`nav`/`section`, so inside `<main>` it is already a
 * plain group in a browser — but `dom-accessibility-api` maps every `<header>` to
 * `banner` unconditionally, which made `getByRole("banner")` see a second navbar
 * on every page using this shell. A `<div>` carries the same meaning in the
 * accessibility tree without the false landmark.
 *
 * @param {object} props
 * @param {string} props.title         the document title, rendered as the only h1
 * @param {string} [props.eyebrow]     small label above the title
 * @param {string} [props.lastUpdated] date line, rendered verbatim
 * @param {import("react").ReactNode} [props.intro] lead text under the header
 * @param {{title: string, content: string}[]} [props.sections] prose entries
 * @param {"prose" | "reading"} [props.width] container measure; `reading` for
 *        pages that lay out grids beside their prose
 * @param {import("react").ReactNode} [props.children] custom document body
 */
const WIDTHS = {
  prose: "max-w-3xl",
  reading: "max-w-[var(--topos-width-reading)]",
};

export function DocumentPageShell({
  title,
  eyebrow,
  lastUpdated,
  intro,
  sections = [],
  width = "prose",
  lang,
  dir,
  headerLabels,
  footerLabels,
  children,
}) {
  return (
    <WebsiteLayout headerLabels={headerLabels} footerLabels={footerLabels}>
      <div
        // The document body can be in a different language from the site chrome
        // around it, and `lang` must describe the text it actually wraps.
        // `WebsiteLayout`'s navbar and footer keep the document language
        // (`<html lang>`); a translated page marks its own content rather than
        // declaring the whole page to be a language the chrome is not written in.
        lang={lang}
        dir={dir}
        className={cn(
          "mx-auto px-6 py-16 lg:px-8",
          WIDTHS[width] ?? WIDTHS.prose,
        )}
      >
        <div className="mb-12">
          {eyebrow ? (
            <p className="text-[11px] font-medium tracking-[0.16em] text-topos-brand-text uppercase">
              {eyebrow}
            </p>
          ) : null}

          <h1 className="mt-3 font-topos-display text-3xl font-semibold text-balance text-topos-ink sm:text-4xl">
            {title}
          </h1>

          {lastUpdated ? (
            <p className="mt-3 text-sm text-topos-ink-subtle tabular-nums">
              Last updated: {lastUpdated}
            </p>
          ) : null}

          {intro ? (
            <div className="mt-4 max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
              {intro}
            </div>
          ) : null}
        </div>

        {sections.length > 0 ? (
          <div className="space-y-10">
            {sections.map((section) => (
              <section key={section.title}>
                <h2 className="mb-3 font-topos-display text-lg font-semibold text-topos-ink">
                  {section.title}
                </h2>
                <p className="max-w-[var(--topos-width-prose)] text-sm/relaxed text-topos-ink-muted">
                  {section.content}
                </p>
              </section>
            ))}
          </div>
        ) : null}

        {children}
      </div>
    </WebsiteLayout>
  );
}

export default DocumentPageShell;
