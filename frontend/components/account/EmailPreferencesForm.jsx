"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import { updateEmailPreferences } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

const PREFERENCE_LABELS = {
  new_login: {
    label: "New Login Alerts",
    desc: "When a new device or browser signs in to your account",
  },
  mfa_changes: {
    label: "MFA Changes",
    desc: "When multi-factor authentication is enabled or disabled",
  },
  mfa_reminder: {
    label: "Two-Factor Reminders",
    desc: "When an administrator asks you to turn on two-factor authentication",
  },
  account_status: {
    label: "Account Status",
    desc: "When your account is suspended or reactivated by an admin",
  },
  security_alerts: {
    label: "Security Alerts",
    desc: "When suspicious activity or fingerprint mismatches are detected",
  },
  team_invitations: {
    label: "Team Invitations",
    desc: "When you are invited to join a team with a specific role",
  },
};

/**
 * A preference switch.
 *
 * Two defects fixed here in slice 7:
 *
 * 1. **The checkbox had no `id`,** while the row rendered `<Label htmlFor={key}>`.
 *    Every preference label therefore pointed at nothing: clicking the visible
 *    text did nothing, and the control reached a screen reader with no name. The
 *    input now carries the `id` the label already referenced.
 * 2. **The toggle had no visible focus state.** The real `<input>` is `sr-only`
 *    and all the styling sat on a sibling `div`, so a keyboard user could not see
 *    which preference they were on. The track now reacts to
 *    `peer-focus-visible`, with an `outline` so it also survives forced-colors.
 */
function Toggle({ name, defaultChecked }) {
  return (
    <label className="relative inline-flex cursor-pointer items-center">
      <input
        id={name}
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        className="peer sr-only"
      />
      <span className="h-5 w-9 rounded-topos-pill bg-topos-surface-sunken outline outline-1 -outline-offset-1 outline-topos-line transition-colors after:absolute after:start-[2px] after:top-[2px] after:h-4 after:w-4 after:rounded-topos-pill after:bg-topos-ink-muted after:transition-transform after:content-[''] peer-checked:bg-topos-brand peer-checked:after:translate-x-full peer-checked:after:bg-topos-on-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-topos-focus motion-reduce:after:transition-none" />
    </label>
  );
}

export function EmailPreferencesForm({ initialPrefs }) {
  const router = useRouter();
  const [version, setVersion] = useState(0);
  const [state, action, isPending] = useActionState(
    updateEmailPreferences,
    null,
  );

  useEffect(() => {
    if (state?.success) {
      toast.success(state.message);
      setVersion((v) => v + 1);
      router.refresh();
    } else if (state?.success === false) {
      toast.error(state.message);
    }
  }, [state, router]);

  return (
    <form key={version} action={action} className="space-y-5">
      <p className="text-sm text-topos-ink-muted">
        Choose which types of email notifications you want to receive. Critical
        emails like password resets and email verification cannot be disabled.
      </p>

      <div className="space-y-4">
        {Object.entries(PREFERENCE_LABELS).map(([key, { label, desc }]) => (
          <div
            key={key}
            className="flex items-start justify-between gap-4 py-3 border-b border-border last:border-b-0"
          >
            <div className="space-y-0.5">
              <Label
                htmlFor={key}
                className="text-sm font-medium cursor-pointer"
              >
                {label}
              </Label>
              <p className="text-xs/relaxed text-topos-ink-muted">{desc}</p>
            </div>
            <Toggle name={key} defaultChecked={initialPrefs?.[key] !== false} />
          </div>
        ))}
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? (
          <Loader2
            aria-hidden="true"
            className="size-4 animate-spin motion-reduce:animate-none"
          />
        ) : null}
        {isPending ? "Saving…" : "Save Preferences"}
      </Button>
    </form>
  );
}
