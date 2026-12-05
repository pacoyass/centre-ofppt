"use client";

import { BellOff, BellRing, Check, Loader2, ShieldAlert } from "lucide-react";
import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";
import { disablePushAction, subscribePushAction } from "@/actions/auth";

const initialState = { success: false, message: "" };

const VAPID_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;

/**
 * The Push API takes a base64url key; `applicationServerKey` wants raw bytes.
 */
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);

  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }

  return output;
}

/**
 * Registers (and unregisters) this browser for "new login detected" alerts.
 *
 * Support and permission are read after mount, never during render, so the
 * server-rendered markup stays stable across hydration.
 *
 * Enabling and disabling are not symmetric on the wire, which is the whole
 * point of this card:
 * - enabling needs `Notification.requestPermission()` inside a user gesture, so
 *   the subscription is produced in the click handler and handed to the action;
 * - disabling must clear BOTH the browser subscription and the backend row.
 *   `subscription.unsubscribe()` alone leaves the row behind, and the backend
 *   then pushes to a dead endpoint on every future login, failing silently.
 *
 * `pending` still comes from `useActionState` rather than a hand-rolled flag.
 */
export function PushNotificationsCard() {
  const [state, dispatch, pending] = useActionState(
    subscribePushAction,
    initialState,
  );
  const [disableState, dispatchDisable, disablePending] = useActionState(
    disablePushAction,
    initialState,
  );
  const [, startTransition] = useTransition();

  const [supported, setSupported] = useState(null);
  const [permission, setPermission] = useState("default");
  const [subscription, setSubscription] = useState(null);
  const [registering, setRegistering] = useState(false);
  const [unregistering, setUnregistering] = useState(false);

  // Mirrors `subscription` so the click handler never reads a stale closure.
  const subscriptionRef = useRef(null);

  const syncSubscription = useCallback((next) => {
    subscriptionRef.current = next;
    setSubscription(next);
  }, []);

  useEffect(() => {
    const usable =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;

    setSupported(usable);
    if (!usable) return;

    setPermission(Notification.permission);

    navigator.serviceWorker
      .getRegistration()
      .then((registration) => registration?.pushManager.getSubscription())
      .then((current) => syncSubscription(current ?? null))
      .catch(() => syncSubscription(null));
  }, [syncSubscription]);

  useEffect(() => {
    if (!state?.message) return;

    if (state.success) {
      toast.success(state.message);
    } else {
      toast.error(state.message);
    }
  }, [state]);

  useEffect(() => {
    if (!disableState?.message) return;

    if (disableState.success) {
      toast.success(disableState.message);
    } else {
      toast.error(disableState.message);
    }
  }, [disableState]);

  async function enablePush() {
    if (!VAPID_PUBLIC_KEY) {
      toast.error("Push notifications are not configured on this deployment.");
      return;
    }

    setRegistering(true);

    try {
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      const granted = await Notification.requestPermission();
      setPermission(granted);

      if (granted !== "granted") {
        toast.error(
          "Your browser blocked notifications. Allow them for this site and try again.",
        );
        return;
      }

      const created = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });

      syncSubscription(created);
      startTransition(() => dispatch(created.toJSON()));
    } catch (error) {
      console.error(error);
      syncSubscription(null);

      if (error.name === "NotAllowedError") {
        toast.error("Notification permission was refused.");
      } else if (error.name === "AbortError") {
        toast.error("The browser cancelled the subscription. Try again.");
      } else {
        toast.error("This device could not be registered for push.");
      }
    } finally {
      setRegistering(false);
    }
  }

  async function disablePush() {
    const current = subscriptionRef.current;

    if (!current) {
      // The UI showed "enabled" but the browser has no subscription: resync
      // rather than claiming a disable that did not happen.
      toast.error("This browser is not subscribed.");
      syncSubscription(null);
      return;
    }

    // Captured before `unsubscribe()`; the server matches on this value.
    const endpoint = current.endpoint;
    setUnregistering(true);

    try {
      const removedLocally = await current.unsubscribe();

      if (!removedLocally) {
        toast.error("The browser refused to unsubscribe. Try again.");
        return;
      }

      syncSubscription(null);
      startTransition(() => dispatchDisable(endpoint));
    } catch (error) {
      console.error(error);
      toast.error("This device could not be unsubscribed.");
    } finally {
      setUnregistering(false);
    }
  }

  const enabled = Boolean(subscription);
  const busy = pending || registering || disablePending || unregistering;
  const blocked = permission === "denied";

  return (
    <section className="bg-topos-surface border border-topos-line rounded-topos-3 overflow-hidden animate-in fade-in slide-in-from-right-4 duration-700 delay-500 motion-reduce:animate-none">
      <div className="p-6 flex items-start justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="size-10 rounded-topos-4 bg-topos-brand-soft flex items-center justify-center shrink-0">
            <BellRing
              aria-hidden="true"
              className="size-5 text-topos-brand-strong"
            />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-topos-ink">
              Login alerts
            </h2>
            <p className="text-sm text-topos-ink-muted mt-1">
              Get a browser notification on this device when a new device signs
              in to your account.
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {supported === null ? (
            <Loader2
              aria-hidden="true"
              className="size-5 animate-spin text-topos-ink-subtle motion-reduce:animate-none"
            />
          ) : enabled ? (
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-2 text-sm font-medium text-topos-success">
                <Check aria-hidden="true" className="size-4" /> Enabled
              </span>
              <button
                type="button"
                onClick={disablePush}
                disabled={busy}
                className="flex items-center gap-2 rounded-topos-3 border border-topos-line bg-topos-surface-raised px-3 py-2 text-sm font-medium text-topos-ink-muted transition-colors hover:bg-topos-surface-sunken hover:text-topos-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50 motion-reduce:transition-none"
              >
                {busy ? (
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                ) : (
                  <BellOff aria-hidden="true" className="size-4" />
                )}
                <span>{busy ? "Disabling…" : "Disable"}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={enablePush}
              disabled={!supported || busy || blocked}
              className="flex items-center gap-2 rounded-topos-3 bg-topos-brand px-4 py-2 text-sm font-medium text-topos-on-brand transition-colors hover:bg-topos-brand-strong shadow-topos-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus disabled:opacity-50 motion-reduce:transition-none"
            >
              {busy ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <BellRing aria-hidden="true" className="size-4" />
              )}
              <span>{busy ? "Enabling…" : "Enable"}</span>
            </button>
          )}
        </div>
      </div>

      {supported === false && (
        <div className="px-6 pb-6 flex items-start gap-3 text-sm text-topos-ink-muted">
          <ShieldAlert aria-hidden="true" className="size-4 shrink-0 mt-0.5" />
          <p>
            This browser does not support push notifications. Try a recent
            desktop browser, or add the site to your home screen on mobile.
          </p>
        </div>
      )}

      {supported && blocked && (
        <div className="px-6 pb-6 flex items-start gap-3 text-sm text-topos-warning">
          <ShieldAlert aria-hidden="true" className="size-4 shrink-0 mt-0.5" />
          <p>
            Notifications are blocked for this site in your browser settings.
            Your browser will not ask again — re-enable them there to use login
            alerts. Email alerts keep working either way.
          </p>
        </div>
      )}
    </section>
  );
}
