"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  confirmSuspensionAppealLinkAction,
  inspectSuspensionAppealLinkAction,
} from "@/actions/auth";
import { Button } from "@/components/ui/button";

/**
 * English defaults for every visible string.
 *
 * The server page passes a translated `labels` object; these defaults keep the
 * component renderable on its own (and keep the existing tests meaningful) without
 * duplicating a second translation layer in the client bundle. They are the `en`
 * catalogue's values, not a fork of them: a mismatch would show up as the page
 * changing wording in English, which the freeze tests catch.
 */
const DEFAULT_LABELS = {
  checking: "Checking private link…",
  invalidLink:
    "This private link is invalid or has expired. Request a new link from the account administrator.",
  continueHint:
    "Continue only if you opened this page from the message sent to your email address.",
  checkLink: "Check private link",
  linkValid:
    "The private link is valid. Confirm to open the appeal instructions. This link can be used once.",
  openInstructions: "Open appeal instructions",
  opening: "Opening…",
  retryLater: "Please try again later.",
};

/** Reads the email fragment locally; fragments never enter HTTP request logs. */
export function SuspensionAppealLinkForm({ labels = DEFAULT_LABELS }) {
  const text = { ...DEFAULT_LABELS, ...labels };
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
        {text.checking}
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
        {text.invalidLink}
      </p>
    );
  }

  if (inspectState?.state !== "valid") {
    return (
      <form action={inspectAction} className="space-y-4">
        <input type="hidden" name="token" value={token} />
        <p className="text-sm text-topos-ink-muted">{text.continueHint}</p>
        <Button type="submit" disabled={inspectPending}>
          {inspectPending ? text.checking : text.checkLink}
        </Button>
        {inspectState?.state === "unavailable" ? (
          <p role="alert" className="text-sm text-topos-danger">
            The link could not be checked right now. {text.retryLater}
          </p>
        ) : null}
      </form>
    );
  }

  return (
    <form action={confirmAction} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <p className="text-sm text-topos-ink-muted">{text.linkValid}</p>
      <Button type="submit" disabled={confirmPending}>
        {confirmPending ? text.opening : text.openInstructions}
      </Button>
      {confirmState?.state === "unavailable" ? (
        <p role="alert" className="text-sm text-topos-danger">
          The link could not be confirmed right now. {text.retryLater}
        </p>
      ) : null}
    </form>
  );
}
