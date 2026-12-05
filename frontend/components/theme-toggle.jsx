"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { useTheme } from "@/components/theme-provider";
import { applyThemeTransition } from "@/lib/theme-transition";

const THEMES = [
  { value: "light", Icon: Sun, label: "Light" },
  { value: "dark", Icon: Moon, label: "Dark" },
  { value: "system", Icon: Monitor, label: "System" },
];

const TRANSITION_STYLES = [
  "circle-center",
  "circle-cursor",
  "slide-left",
  "slide-right",
  "slide-top",
  "slide-bottom",
  "split-vertical",
  "split-horizontal",
  "corners",
  "diagonal-left",
  "diagonal-right",
  "zoom-in",
  "zoom-out",
  "fade",
];

const randomStyle = () =>
  TRANSITION_STYLES[Math.floor(Math.random() * TRANSITION_STYLES.length)];

/**
 * One pill slot: `h-8 w-8` is 32px and the row is spaced by `gap-0.5` (2px).
 * Stated once, because the pill and the buttons must agree exactly or the pill
 * drifts off its button by the third step.
 */
const SLOT_PX = 34;

/**
 * UI Phase 2.1: two placements, one theme source.
 *
 * `inline` is shell chrome: the console and workspace topbars own the control.
 * `floating` is the page overlay, kept by `FloatingThemeToggle` for the routes
 * that render no shell at all. Both read the single provider in
 * `app/layout.js`; neither keeps state of its own.
 *
 * Phase 3′: no Framer Motion. The indicator slides with a CSS transform, the
 * icons transition with CSS, and the label bubble is revealed on hover *and*
 * keyboard focus (the Framer version only handled the mouse). This matters
 * because the toggle renders in the root layout of every public page: it was
 * the last thing pulling a 44 KB animation library into routes that animate
 * with CSS alone. `globals.css` reduces every animation and transition to
 * 0.01ms under `prefers-reduced-motion`, so the CSS version honours the setting
 * exactly as the Framer `MotionConfig` did - without shipping Framer.
 */
export function ModeToggle({ variant = "floating" }) {
  const floating = variant === "floating";
  const { theme, setTheme } = useTheme();
  const [selected, setSelected] = useState("");
  const [mounted, setMounted] = useState(false);

  // Avoid hydration mismatch
  useEffect(() => setMounted(true), []);

  // Keep local state in sync with the single theme source. Persistence (cookie
  // + localStorage) is owned by ThemeProvider.setTheme; writing the cookie here
  // would clobber the stored preference on mount, before the provider restores it.
  useEffect(() => {
    if (theme) {
      setSelected(theme);
    }
  }, [theme]);

  const handleChange = (value, event) => {
    if (!value || value === selected) return;
    applyThemeTransition({
      setTheme,
      value,
      event,
      style: randomStyle(),
      duration: 700,
    });
  };

  // Don't render on server — avoids flash of wrong theme icon
  if (!mounted) return null;

  const activeIndex = THEMES.findIndex((entry) => entry.value === selected);

  return (
    <div className={floating ? "fixed bottom-5 right-5 z-50" : "relative"}>
      {/* Container pill */}
      <div className="relative flex items-center gap-0.5 p-1 rounded-2xl border border-border bg-card/80 backdrop-blur-xl shadow-topos-3 animate-in fade-in slide-in-from-bottom-2 duration-300">
        {/* Single indicator, translated to the active slot. */}
        {activeIndex >= 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1 top-1 h-8 w-8 rounded-xl bg-primary shadow-md shadow-primary/30 transition-transform duration-300 ease-out"
            style={{ transform: `translateX(${activeIndex * SLOT_PX}px)` }}
          />
        )}

        {THEMES.map(({ value, Icon, label }) => {
          const isActive = selected === value;

          return (
            <div key={value} className="relative group">
              <button
                type="button"
                aria-label={`Switch to ${label} mode`}
                aria-pressed={isActive}
                onClick={(e) => handleChange(value, e)}
                className="relative z-10 h-8 w-8 flex items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-topos-focus focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Icon
                  className={`size-3.5 transition-[color,transform] duration-300 ease-out ${
                    isActive
                      ? "scale-110 text-primary-foreground"
                      : "text-muted-foreground group-hover:text-foreground"
                  }`}
                />
              </button>

              {/* Decorative: the button already names its mode, so the bubble is
                  hidden from assistive tech. Revealed on hover and on keyboard
                  focus, which the mouse-only Framer version could not do. */}
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-widest whitespace-nowrap bg-card border border-border text-foreground shadow-lg opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 ${
                  floating ? "bottom-full mb-2" : "top-full mt-2"
                }`}
              >
                {label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
