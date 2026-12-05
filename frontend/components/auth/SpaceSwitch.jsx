"use client";

import { GraduationCap, ShieldCheck } from "lucide-react";
import Link from "next/link";

import {
  LOGIN_HREF,
  SPACE_HINTS,
  SPACE_IDS,
  SPACE_LABELS,
  STUDENT_MODE_LABELS,
  STUDENT_MODES,
} from "@/lib/auth/spaces";

/**
 * The Student / Teacher space switch.
 *
 * Two spaces, because the two audiences authenticate with different things and
 * against different endpoints. A student's first sign-in is a **student number**
 * plus a **temporary password**, verified by `POST /api/auth/student-login`;
 * afterwards they sign in with the email and permanent password they chose
 * during setup. A teacher, an administrator and every settled account use the
 * ordinary email login. One combined form could only serve one of those, and the
 * single generic "Sign in" served the wrong one for every new student.
 *
 * ## Why these are links and not client-side state
 *
 * The selection has to survive a refresh and be reachable by a direct URL, so it
 * lives in a query parameter (`?space=student` / `?space=teacher`). Rendering the
 * two as `Link`s keeps the deep link shareable, makes both entries work without
 * JavaScript, and means the back button undoes a switch instead of leaving the
 * page.
 *
 * ## Accessibility
 *
 * These are navigations, not tab panels: the two spaces are separate addresses,
 * so `aria-current="page"` is the honest state. `role="tablist"` would promise
 * arrow-key handling and in-page panel switching that this does not do.
 *
 * Colour is never the only signal — the active entry also carries a filled
 * surface, a surface-level border and `aria-current` — so the state survives a
 * monochrome or high-contrast rendering.
 */

/** Icons live here, not in the shared data module: they are client components. */
const ICONS = {
  student: GraduationCap,
  teacher: ShieldCheck,
};

/**
 * @param {{active: "student"|"teacher"}} props
 */
export function SpaceSwitch({ active }) {
  return (
    <nav aria-label="Sign-in space">
      <ul className="grid grid-cols-2 gap-1 rounded-topos-2 border border-border bg-muted/40 p-1">
        {SPACE_IDS.map((id) => {
          const isActive = active === id;
          const Icon = ICONS[id];

          return (
            <li key={id}>
              <Link
                href={`${LOGIN_HREF}?space=${id}`}
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive
                    ? "flex items-center justify-center gap-2 rounded-topos-1 bg-background px-3 py-2.5 text-sm font-medium text-foreground shadow-sm"
                    : "flex items-center justify-center gap-2 rounded-topos-1 px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none"
                }
              >
                <Icon aria-hidden="true" className="h-4 w-4" />
                {SPACE_LABELS[id]}
              </Link>
            </li>
          );
        })}
      </ul>

      <p className="mt-2 text-center text-xs text-muted-foreground">
        {SPACE_HINTS[active]}
      </p>
    </nav>
  );
}

/**
 * The two Student Space modes, as links on the same pattern as the space switch.
 *
 * `setup` is the canonical first-time address (`/auth/login?space=student`) and
 * `password` adds `&mode=password`, so each mode is shareable and survives a
 * refresh without any client state.
 *
 * Rendered only inside the Student Space — the Teacher Space has one mode.
 *
 * @param {{mode: "setup"|"password"}} props
 */
export function StudentModeSwitch({ mode }) {
  return (
    <nav aria-label="Student sign-in mode">
      <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs">
        {STUDENT_MODES.map((id) => {
          const isActive = mode === id;
          const href =
            id === "setup"
              ? `${LOGIN_HREF}?space=student`
              : `${LOGIN_HREF}?space=student&mode=password`;

          return (
            <li key={id}>
              <Link
                href={href}
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive
                    ? "font-medium text-foreground underline decoration-2 underline-offset-4"
                    : "text-muted-foreground transition-colors hover:text-foreground motion-reduce:transition-none"
                }
              >
                {STUDENT_MODE_LABELS[id]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export default SpaceSwitch;
