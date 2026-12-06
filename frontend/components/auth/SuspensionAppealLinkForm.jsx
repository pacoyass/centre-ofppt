"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  confirmSuspensionAppealLinkAction,
  inspectSuspensionAppealLinkAction,
} from "@/actions/auth";
import { Button } from "@/components/ui/button";

/** Reads the email fragment locally; fragments never enter HTTP request logs. */
export function SuspensionAppealLinkForm() {
  const [token, setToken] = useState(null);
  const [inspectState, inspectAction, inspectPending] = useActionState(
    inspectSuspensionAppealLinkAction,
    null,
  );
  const [confirmState, confirmAction, confirmPending] = useActionState(
    confirmSuspensionAppealLinkAction,
    null,
  );

  /**
   * The fragment is read once per page load and then stripped from the address
   * bar. React StrictMode — on by default in `next dev` — runs an effect, its
   * cleanup, then the effect again **on the same instance**, so refs survive. The
   * strip is a global side effect that survives too, which meant the second pass
   * read an already-empty hash, set the token to `""`, and reported every freshly
   * mailed link as "invalid or expired" in development only. This guard makes the
   * capture idempotent: the token comes out of the hash before the hash is
   * removed, and the second pass re-uses it instead of re-reading.
   */
  const captured = useRef(false);

  useEffect(() => {
    if (captured.current) return;
    captured.current = true;

    const params = new URLSearchParams(window.location.hash.slice(1));
    const value = params.get("token");
    setToken(typeof value === "string" ? value : "");
    if (value) window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (token === null) {
    return (
      <p role="status" className="text-sm text-topos-ink-muted">
        Checking private link…
      </p>
    );
  }

  if (
    !token ||
    inspectState?.state === "invalid" ||
    confirmState?.state === "invalid"
  ) {
    return (
      <p role="status" className="text-sm text-topos-ink-muted">
        This private link is invalid or has expired. Request a new link from the
        account administrator.
      </p>
    );
  }

  if (inspectState?.state !== "valid") {
    return (
      <form action={inspectAction} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <p className="text-sm text-topos-ink-muted">
          Continue only if you opened this page from the message sent to your
          email address.
        </p>
        <Button type="submit" disabled={inspectPending}>
          {inspectPending ? "Checking…" : "Check private link"}
        </Button>
        {inspectState?.state === "unavailable" ? (
          <p role="alert" className="text-sm text-topos-danger">
            The link could not be checked right now. Please try again later.
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <form action={confirmAction} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm text-topos-ink-muted">
        The private link is valid. Confirm to open the appeal instructions. This
        link can be used once.
      </p>
      <Button type="submit" disabled={confirmPending}>
        {confirmPending ? "Opening…" : "Open appeal instructions"}
      </Button>
      {confirmState?.state === "unavailable" ? (
        <p role="alert" className="text-sm text-topos-danger">
          The link could not be confirmed right now. Please try again later.
        </p>
      ) : null}
    </form>
  );
}
