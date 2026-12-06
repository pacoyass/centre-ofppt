"use client";

import { useActionState } from "react";
import { setLocaleAction } from "@/actions/locale";

/**
 * The language switcher.
 *
 * A plain `<form>` driven by `useActionState`, because choosing a language is a
 * mutation and the project routes every mutation through a form rather than a
 * bare `onClick` — it keeps the control working without JavaScript and gives the
 * action a single, testable entry point.
 *
 * ## Why the locale names are literals here, not catalogue entries
 *
 * A language list is the one place where translating the label defeats the
 * purpose: "Français" has to look like French to someone who cannot read the
 * current language. Each option is named in its own language, which is also what
 * `lang` on the button declares. These are endonyms, not interface copy.
 */
const OPTIONS = [
  { value: "fr", label: "Français" },
  { value: "ar", label: "العربية" },
  { value: "en", label: "English" },
];

export function LocaleSwitcher({ current, label }) {
  const [state, action, pending] = useActionState(setLocaleAction, null);

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <span className="sr-only">{label}</span>
      {OPTIONS.map((option) => {
        const active = option.value === current;
        return (
          <button
            key={option.value}
            type="submit"
            name="locale"
            value={option.value}
            lang={option.value}
            aria-current={active ? "true" : undefined}
            disabled={pending || active}
            className="min-h-9 rounded-topos-1 px-2.5 text-sm text-topos-ink-muted underline decoration-topos-line-strong decoration-1 underline-offset-4 transition-colors hover:text-topos-ink hover:decoration-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:no-underline disabled:opacity-100 aria-[current]:font-semibold aria-[current]:text-topos-ink motion-reduce:transition-none"
          >
            {option.label}
          </button>
        );
      })}
      {state?.error === "unsupported-locale" ? (
        <span role="alert" className="text-sm text-topos-danger">
          {label}
        </span>
      ) : null}
    </form>
  );
}
