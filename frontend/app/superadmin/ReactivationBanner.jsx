"use client";

import { X } from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import { markNotificationRead } from "@/actions/notifications";

export default function ReactivationBanner() {
  const [notificationId, setNotificationId] = useState(null);

  useEffect(() => {
    fetch("/api/notifications?limit=5")
      .then((r) => r.json())
      .then((data) => {
        const n = (data.notifications || []).find(
          (n) => n.type === "account_activated" && !n.read,
        );
        if (n) setNotificationId(n.id);
      })
      .catch(() => {});
  }, []);

  const [, dismissAction] = useActionState(async () => {
    if (!notificationId) return null;
    await markNotificationRead(notificationId);
    setNotificationId(null);
    return null;
  }, null);

  if (!notificationId) return null;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-topos-2 border border-topos-success/25 bg-topos-success-soft px-4 py-3">
      <div>
        <p className="text-sm font-semibold text-topos-ink">
          Account Reactivated
        </p>
        <p className="text-xs text-topos-ink mt-0.5">
          Your account was reactivated by an administrator. You now have full
          access again.
        </p>
      </div>
      <form action={dismissAction}>
        <button
          type="submit"
          className="w-7 h-7 flex items-center justify-center text-topos-success hover:opacity-70 transition-opacity"
        >
          <X className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
