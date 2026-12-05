import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * PageHeader — the single header shape for every route archetype.
 *
 * Props
 *   eyebrow      node              optional small label above the title
 *   title        node              required; rendered as the page <h1>
 *   description  node              optional supporting line, capped to a readable measure
 *   breadcrumbs  {label, href}[]   optional; the last entry renders as the current page
 *   actions      node              optional right-aligned slot (buttons, links)
 *   className    string
 *   children     node              optional content rendered below the title row
 *
 * Presentation only: it owns no state and never derives data. It is safe to
 * render from a Server Component.
 */
function PageHeader({
  eyebrow,
  title,
  description,
  breadcrumbs,
  actions,
  className,
  children,
}) {
  const trail = Array.isArray(breadcrumbs) ? breadcrumbs.filter(Boolean) : [];

  return (
    <header
      data-slot="page-header"
      className={cn("flex flex-col gap-4", className)}
    >
      {trail.length > 0 && (
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-2 text-xs text-topos-ink-subtle">
            {trail.map((crumb, index) => {
              const isCurrent = index === trail.length - 1;
              const label = crumb.label ?? crumb.href;

              return (
                <li
                  key={crumb.href ?? label}
                  className="flex items-center gap-2"
                >
                  {index > 0 && <span aria-hidden="true">/</span>}
                  {isCurrent || !crumb.href ? (
                    <span
                      aria-current={isCurrent ? "page" : undefined}
                      className={cn(isCurrent && "text-topos-ink")}
                    >
                      {label}
                    </span>
                  ) : (
                    <Link
                      href={crumb.href}
                      className="transition-colors hover:text-topos-ink focus-visible:ring-2 focus-visible:ring-topos-focus focus-visible:outline-none"
                    >
                      {label}
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
      )}

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          {eyebrow && (
            <p className="text-xs font-medium tracking-[0.12em] text-topos-ink-subtle uppercase">
              {eyebrow}
            </p>
          )}
          <h1 className="font-topos-display text-2xl font-semibold text-balance text-topos-ink sm:text-3xl">
            {title}
          </h1>
          {description && (
            <p className="max-w-[var(--topos-width-prose)] text-sm text-topos-ink-muted">
              {description}
            </p>
          )}
        </div>

        {actions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
      </div>

      {children}
    </header>
  );
}

export { PageHeader };
