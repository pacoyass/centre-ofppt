"use client";

import { CheckCircle2, Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { fetchExportData } from "@/actions/auth";

export default function DataExportClient() {
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  const handleExport = async () => {
    setLoading(true);
    setSuccess(false);
    // Slice 7: a falsy result used to just stop the spinner, so a failed export
    // looked identical to a click that did nothing. The failure now says so.
    setError("");

    let data = null;
    try {
      data = await fetchExportData();
    } catch {
      data = null;
    }

    if (!data) {
      setLoading(false);
      setError(
        "Your export could not be prepared. Nothing was downloaded — try again, and contact an administrator if it keeps failing.",
      );
      return;
    }

    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `account-export-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);

    setLoading(false);
    setSuccess(true);
    setTimeout(() => setSuccess(false), 5000);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-topos-ink">
          Download your data
        </h2>
        <p className="text-sm/relaxed text-topos-ink-muted">
          Export all your account data in JSON format. This includes your
          profile, activity logs, sessions, devices, connected accounts,
          passkeys, notifications, and more.
        </p>
      </div>

      <button
        type="button"
        onClick={handleExport}
        disabled={loading}
        className="flex w-full items-center justify-center gap-3 rounded-topos-2 bg-topos-brand px-4 py-3 text-sm font-semibold text-topos-on-brand transition-colors hover:bg-topos-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50"
      >
        {loading ? (
          <>
            <Loader2
              aria-hidden="true"
              className="size-4 animate-spin motion-reduce:animate-none"
            />
            Exporting…
          </>
        ) : success ? (
          <>
            <CheckCircle2 aria-hidden="true" className="size-4" />
            Downloaded successfully
          </>
        ) : (
          <>
            <Download aria-hidden="true" className="size-4" />
            Export my data
          </>
        )}
      </button>

      {/* Announced, because the button's own label change is not reliably read
          out while focus stays on it. */}
      <p aria-live="polite" className="sr-only">
        {loading
          ? "Preparing your export."
          : success
            ? "Your export has been downloaded."
            : error}
      </p>

      {error ? (
        <div
          role="alert"
          className="rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-4 py-3 text-xs/relaxed text-topos-ink"
        >
          {error}
        </div>
      ) : null}
    </div>
  );
}
