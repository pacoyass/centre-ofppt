"use client";

import { Bell, Trash2 } from "lucide-react";
import { useActionState } from "react";

import {
  deleteNotification,
  markNotificationRead,
} from "@/actions/notifications";

/**
 * Decorative type glyphs. `aria-hidden` is applied at the call site: the
 * notification's own title already says what happened, so announcing "key
 * emoji" before it only adds noise for a screen reader.
 */
const TYPE_ICONS = {
  new_login: "🔑",
  mfa_enabled: "🔒",
  mfa_disabled: "🔓",
  password_changed: "🔐",
  email_verified: "✓",
  account_locked: "🚫",
  account_suspended: "🚫",
  account_activated: "✅",
  team_invitation: "📧",
  security_alert: "⚠",
};

/**
 * One notification row. Shared by the notifications page and the topbar bell's
 * dropdown, so its root stays a `div` — the bell renders these bare inside a
 * `div`, where a list item would be invalid.
 *
 * Three accessibility defects were fixed here in slice 4:
 *
 *   1. The row's actions were `opacity-0` until hover. That hid them from the
 *      mouse, but they stayed **focusable**, so a keyboard user tabbed onto two
 *      invisible buttons. The group now also reveals on `focus-within`.
 *   2. The actions carried only `title`, which is not reliably announced. They
 *      now have real `aria-label`s.
 *   3. `text-muted-foreground/40–70` put already-muted text far below AA
 *      contrast. The tokens are used at full strength instead, and the timestamp
 *      is `11px` rather than an unreadable `10px`.
 *
 * Unread state is carried by a brand left rule **and** an `sr-only` word, never
 * by colour alone.
 */
export function NotificationItem({ notification, onUpdate }) {
  const [, markAction] = useActionState(async () => {
    const result = await markNotificationRead(notification.id);
    if (result.success) onUpdate?.();
    return result;
  }, null);

  const [, deleteAction] = useActionState(async () => {
    const result = await deleteNotification(notification.id);
    if (result.success) onUpdate?.();
    return result;
  }, null);

  const unread = !notification.read;

  return (
    <div
      className={`group flex items-start gap-3 border-l-2 px-4 py-3 transition-colors ${
        unread
          ? "border-l-topos-brand bg-topos-surface-raised"
          : "border-l-transparent"
      }`}
    >
      <span aria-hidden="true" className="mt-0.5 shrink-0 text-sm">
        {TYPE_ICONS[notification.type] || <Bell className="size-4" />}
      </span>

      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-topos-ink">
          {notification.title}
          {unread ? <span className="sr-only"> (unread)</span> : null}
        </p>
        {notification.body ? (
          <p className="mt-0.5 line-clamp-2 text-xs/relaxed text-topos-ink-muted">
            {notification.body}
          </p>
        ) : null}
        <p className="mt-1 text-[11px] text-topos-ink-subtle tabular-nums">
          {formatRelativeTime(notification.createdAt)}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
        {unread ? (
          <form action={markAction}>
            <button
              type="submit"
              aria-label={`Mark "${notification.title}" as read`}
              className="flex size-6 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-topos-pill bg-topos-brand"
              />
            </button>
          </form>
        ) : null}
        <form action={deleteAction}>
          <button
            type="submit"
            aria-label={`Delete "${notification.title}"`}
            className="flex size-6 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}

function formatRelativeTime(dateStr) {
  if (!dateStr) return "";
  const now = Date.now();
  const date = new Date(dateStr).getTime();
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "medium",
    timeZone: "Africa/Casablanca",
  }).format(new Date(dateStr));
}
