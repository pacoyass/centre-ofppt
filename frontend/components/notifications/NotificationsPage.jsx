"use client";

import { Bell, CheckCheck, ChevronLeft, ChevronRight } from "lucide-react";
import { useActionState, useCallback, useEffect, useState } from "react";

import { markAllNotificationsRead } from "@/actions/notifications";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { NotificationItem } from "./NotificationItem";

/**
 * Shared by all four consoles. `description` is optional and additive: when it is
 * not passed (the /admin, /teacher and /account routes) this component renders the
 * same surface without the extra sentence, so only the SUPERADMIN console gains
 * one.
 *
 * ## What the redesign changed, and what it deliberately did not
 *
 * Data flow is untouched: this remains a client component that reads
 * `/api/notifications` through the route handler and mutates through
 * `markAllNotificationsRead` in a real `<form>` via `useActionState`. That
 * asymmetry with the dashboard — which reads notifications server-side, and is
 * asserted to do so by `teacher-security.test.jsx` — is pre-existing and is not
 * this slice's to change.
 *
 * Changed: the shared `PageHeader`, `Button` and `EmptyState` primitives replace
 * hand-rolled markup; `topos-*` tokens replace legacy names and 8/12px radii; the
 * two icon-only pagination buttons gained `aria-label`s (they had none, so a
 * screen-reader user heard "button" twice with no way to tell them apart); and
 * the `text-muted-foreground/40–60` text is gone, because reducing an already
 * muted colour to 40% opacity drops it far below AA contrast.
 */
export default function NotificationsPage({ description }) {
  const [data, setData] = useState({
    notifications: [],
    total: 0,
    page: 1,
    totalPages: 0,
  });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const fetchPage = useCallback(async (p) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/notifications?page=${p}&limit=20`);
      const json = await res.json();
      setData(json);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPage(page);
  }, [page, fetchPage]);

  const handleRefresh = () => fetchPage(page);

  const [, markAllAction] = useActionState(async () => {
    const result = await markAllNotificationsRead();
    if (result.success) handleRefresh();
    return result;
  }, null);

  const hasUnread = data.notifications.some((n) => !n.read);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Teacher Area"
        title="Notifications"
        description={
          description ||
          "Everything that has happened on your account, newest first."
        }
        actions={
          hasUnread ? (
            <form action={markAllAction}>
              <Button type="submit" variant="outline" size="sm">
                <CheckCheck data-icon="inline-start" aria-hidden="true" />
                Mark all as read
              </Button>
            </form>
          ) : null
        }
      />

      <p
        className="text-xs text-topos-ink-subtle tabular-nums"
        aria-live="polite"
      >
        {data.total} notification{data.total === 1 ? "" : "s"}
      </p>

      <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
        {loading && data.notifications.length === 0 ? (
          <div
            className="flex items-center justify-center py-16"
            role="status"
            aria-busy="true"
            aria-label="Loading notifications"
          >
            <span className="size-6 animate-spin rounded-topos-pill border-2 border-topos-line border-t-topos-brand motion-reduce:animate-none" />
          </div>
        ) : data.notifications.length === 0 ? (
          <div className="py-10">
            <EmptyState
              icon={Bell}
              title="No notifications yet"
              description="Notifications from security events will appear here."
            />
          </div>
        ) : (
          /* A `div`, not a `ul`: `NotificationItem` is a `div` and is also
             rendered bare (unwrapped) inside the topbar bell's dropdown, so a
             list element here would be invalid there. */
          <div className="divide-y divide-topos-line">
            {data.notifications.map((n) => (
              <NotificationItem
                key={n.id}
                notification={n}
                onUpdate={handleRefresh}
              />
            ))}
          </div>
        )}
      </div>

      {data.totalPages > 1 ? (
        <div className="flex items-center justify-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Previous page"
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page <= 1}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="text-xs text-topos-ink-subtle tabular-nums">
            Page {data.page} of {data.totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Next page"
            onClick={() => setPage(Math.min(data.totalPages, page + 1))}
            disabled={page >= data.totalPages}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
