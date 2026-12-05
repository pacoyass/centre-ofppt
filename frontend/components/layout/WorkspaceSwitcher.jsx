"use client";

import { ArrowLeftRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { setWorkspaceCookie } from "@/lib/workspaces/workspaces";

/**
 * Explicit workspace switch. It renders links only: the session, the granted
 * roles and every route guard stay untouched, so switching can never widen
 * access. Nothing renders for a single-workspace account.
 *
 * §B.4: choosing a workspace also remembers it in the `workspace` cookie. That
 * write is a UI preference only — it never re-authenticates and never changes
 * the session's roles, and the value is re-validated against the session's
 * capabilities on the next read.
 *
 * ## Slice 9 — inks and the collapsed rail
 *
 * Both shells render this, so its contrast is a student-and-teacher problem at
 * once. The toggle's label was `text-muted-foreground/50` (≈2.8:1) and the group
 * heading `text-muted-foreground/30` (≈1.9:1) — the least readable text in either
 * shell. Both are full-strength tokens now.
 *
 * The collapsed rail also lost its accessible name: the visible text is dropped
 * when `collapsed`, and the only replacement was a `title` attribute, which is not
 * an accessible name and does not survive a screen reader in browse mode. It now
 * carries an `aria-label` unconditionally, so the control is named in both states.
 */
export function WorkspaceSwitcher({
  workspaces = [],
  current,
  variant = "menu",
  collapsed = false,
  onNavigate,
}) {
  const [open, setOpen] = useState(false);
  const others = workspaces.filter((workspace) => workspace.id !== current);

  if (others.length === 0) return null;

  if (variant === "rail") {
    return (
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label="Switch workspace"
          title={collapsed ? "Switch workspace" : undefined}
          className="flex w-full items-center gap-3 px-3 py-2 text-xs text-topos-ink-muted transition-colors hover:bg-topos-surface-raised hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
        >
          <ArrowLeftRight aria-hidden="true" className="size-3.5 shrink-0" />
          {!collapsed && <span className="truncate">Switch workspace</span>}
        </button>
        {open ? (
          <div
            role="menu"
            className="absolute bottom-full left-0 z-50 mb-1 w-48 border border-topos-line bg-topos-surface-raised py-1"
          >
            {others.map((workspace) => (
              <Link
                key={workspace.id}
                role="menuitem"
                href={workspace.href}
                onClick={() => {
                  setWorkspaceCookie(workspace.id);
                  setOpen(false);
                  onNavigate?.();
                }}
                className="flex items-center gap-2 px-4 py-2.5 text-sm text-topos-ink-muted transition-colors hover:bg-topos-surface-sunken hover:text-topos-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
              >
                {workspace.label}
              </Link>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-1 border-t border-topos-line pt-1">
      <p className="px-4 pt-2 pb-1 text-[11px] font-medium tracking-[0.14em] text-topos-ink-subtle uppercase">
        Switch workspace
      </p>
      {others.map((workspace) => (
        <Link
          key={workspace.id}
          href={workspace.href}
          onClick={() => {
            setWorkspaceCookie(workspace.id);
            onNavigate?.();
          }}
          className="flex items-center gap-2 px-4 py-2.5 text-sm text-topos-ink-muted transition-colors hover:bg-topos-surface-raised hover:text-topos-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-topos-focus motion-reduce:transition-none"
        >
          <ArrowLeftRight aria-hidden="true" className="size-4" />
          {workspace.label}
        </Link>
      ))}
    </div>
  );
}
