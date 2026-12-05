"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { markAllNotificationsRead } from "@/actions/notifications";
import { NotificationItem } from "./NotificationItem";

export function NotificationBell({ viewAllHref = "/admin/notifications" }) {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef(null);
  const intervalRef = useRef(null);

  const fetchUnreadCount = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications/unread-count");
      const json = await res.json();
      setUnreadCount(json.count ?? 0);
    } catch {
      /* ignore */
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=5");
      const json = await res.json();
      setNotifications(json.notifications || []);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRefresh = async () => {
    await Promise.all([fetchUnreadCount(), fetchNotifications()]);
  };

  useEffect(() => {
    fetchUnreadCount();
    intervalRef.current = setInterval(fetchUnreadCount, 30000);
    return () => clearInterval(intervalRef.current);
  }, [fetchUnreadCount]);

  useEffect(() => {
    const onVisibility = () => {
      if (!document.hidden) fetchUnreadCount();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [fetchUnreadCount]);

  useEffect(() => {
    if (open) {
      fetchNotifications();
      fetchUnreadCount();
    }
  }, [open, fetchUnreadCount, fetchNotifications]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  /**
   * Escape closes the dropdown and returns focus to the trigger.
   *
   * Slice 7: the panel could only be dismissed with a mouse — outside-click was
   * the sole handler — so a keyboard user who opened it was stuck in it, and the
   * trigger never reported `aria-expanded`, so a screen reader was not told a
   * panel had opened at all. The account menu in `WorkspaceShell` gained exactly
   * this in slice 2; the bell was missed. Behaviour for mouse users is unchanged.
   */
  const triggerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const [_markAllState, markAllAction] = useActionState(async () => {
    const result = await markAllNotificationsRead();
    if (result.success) {
      handleRefresh();
    }
    return result;
  }, null);

  // The badge is the button's visible label, so the accessible name has to
  // contain it verbatim ("1", "9+"): a name that says only "Notifications"
  // disagrees with what sighted users read, which is what Lighthouse's
  // label-content-name-mismatch flags.
  const badgeText = unreadCount > 9 ? "9+" : String(unreadCount);

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="notification-bell-panel"
        className="relative flex size-8 items-center justify-center rounded-topos-1 text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
        aria-label={
          unreadCount > 0
            ? `Notifications, ${badgeText} unread`
            : "Notifications"
        }
      >
        <Bell aria-hidden="true" className="size-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-topos-pill bg-topos-danger text-[10px] font-bold text-topos-on-brand tabular-nums">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          id="notification-bell-panel"
          className="absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden rounded-topos-2 border border-topos-line-strong bg-topos-surface"
        >
          <div className="flex items-center justify-between border-b border-topos-line px-4 py-2.5">
            <span className="text-sm font-semibold text-topos-ink">
              Notifications
            </span>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <form action={markAllAction}>
                  <button
                    type="submit"
                    className="rounded-topos-1 px-1.5 py-0.5 text-[11px] text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
                  >
                    Mark all read
                  </button>
                </form>
              )}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto">
            {loading && notifications.length === 0 ? (
              <div
                className="flex items-center justify-center py-8"
                role="status"
                aria-busy="true"
                aria-label="Loading notifications"
              >
                <span className="size-5 animate-spin rounded-topos-pill border-2 border-topos-line border-t-topos-brand motion-reduce:animate-none" />
              </div>
            ) : notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-topos-ink-subtle">
                <Bell aria-hidden="true" className="mb-2 size-8" />
                <p className="text-xs">No notifications yet</p>
              </div>
            ) : (
              notifications.map((n) => (
                <NotificationItem
                  key={n.id}
                  notification={n}
                  onUpdate={handleRefresh}
                />
              ))
            )}
          </div>

          <Link
            href={viewAllHref}
            onClick={() => setOpen(false)}
            className="block border-t border-topos-line py-2.5 text-center text-xs text-topos-ink-muted transition-colors hover:text-topos-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-topos-focus"
          >
            View all notifications
          </Link>
        </div>
      )}
    </div>
  );
}
