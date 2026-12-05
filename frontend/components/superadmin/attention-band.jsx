import {
  AlertTriangle,
  ArrowRight,
  CircleAlert,
  Info,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";

import { attentionState } from "@/lib/superadmin/severity";
import { THRESHOLDS } from "@/lib/superadmin/thresholds";

/**
 * The "Needs attention" band - the first thing on the overview.
 *
 * ## What it is for
 *
 * It answers one question: what deserves a look, and where to look. Every item
 * links somewhere that can answer it. It does not claim the console can *fix*
 * what it reports - the operator cannot verify an address or switch on 2FA for
 * somebody else - so the copy names who acts instead of promising a remedy.
 *
 * Both account-level items link to the user list filtered to the rows that
 * produced them: unverified addresses to `?emailVerified=false`, accounts without
 * 2FA to `?mfaEnabled=false`. Those are exactly the rows the per-row "Resend
 * verification" and "Remind 2FA" actions appear on, so the finding and the
 * control that acts on it are one click apart.
 *
 * That is also why the unverified item used to have no destination at all:
 * before the list could filter on `emailVerified` there was no view that answered
 * it, and linking to a list that could not was worse than saying so.
 * Everything it reports is derived from the same aggregate the tiles below
 * render, so it can never disagree with them.
 *
 * ## Why it carries no figures
 *
 * The wireframe it implements states the condition and the action, not the
 * number: "MFA adoption is below the 50% threshold", not "36%". The figures are
 * in the state band and the security panel immediately below, and repeating one
 * of them here would put the same figure on screen twice with no way to tell
 * which is authoritative.
 *
 * ## Why there are four states and not two
 *
 * `clear` is a claim about every indicator. When one could not be read the band
 * says `partial` instead, and when none could be read it says `unavailable` - so
 * a failed read never presents itself as a healthy platform. Severity is never
 * carried by colour alone: each item states its severity in words, which is what
 * keeps it legible without colour (WCAG 1.4.1).
 */

/** Per-indicator presentation: title, action and destination. */
const INDICATOR_PRESENTATION = {
  mfaAdoption: {
    icon: ShieldCheck,
    // The number is read from the policy, not written into the sentence, so the
    // copy cannot drift from the threshold that produced the item.
    //
    // Both clauses are needed and both are true: the operator cannot switch 2FA
    // on for somebody else, and the console does let them nudge that person. Keep
    // only the first and the item reads as an instruction this console cannot
    // carry out; keep only the second and it implies the console can enable 2FA,
    // which it cannot.
    title: (severity) =>
      severity === "danger"
        ? `MFA adoption is below the ${THRESHOLDS.mfaAdoption.dangerBelow}% danger threshold — members enable 2FA themselves, and you can send them a reminder`
        : `MFA adoption is below the ${THRESHOLDS.mfaAdoption.warningBelow}% target — members enable 2FA themselves, and you can send them a reminder`,
    // Filtered to the accounts that produced the finding, which is the list where
    // the per-row "Remind 2FA" action lives.
    action: "Review accounts without 2FA",
    href: "/superadmin/users?mfaEnabled=false",
  },
  lockedAccounts: {
    icon: AlertTriangle,
    title: () => "Accounts are locked after failed sign-ins",
    action: "View audit logs",
    href: "/superadmin/audit-logs",
  },
  unverifiedEmails: {
    icon: CircleAlert,
    title: () => "Some email addresses are unverified",
    // The user list filters on `emailVerified`, and an unverified row carries the
    // per-row "Resend verification" action, so this lands on exactly the rows
    // that produced the finding - and on the control that can act on them.
    action: "Review unverified accounts",
    href: "/superadmin/users?emailVerified=false",
  },
};

/**
 * Severity chrome.
 *
 * The row itself is neutral on purpose. A status tint is `color-mix(in oklab,
 * <tone> 18%, surface)`, which lifts the background *toward* the tone, so status
 * text on its own tint measures 3.99:1 (danger) and 4.00:1 (warning) in dark
 * mode against the 4.5:1 that small text needs — the tone tokens are tuned for
 * `--topos-surface`, which is what the other panels put them on. The repo
 * already forbids the pairing (`contrast.test.js`, "never puts semantic text on
 * a resting -soft tint") and its math guard asserts the shortfall.
 *
 * The tint therefore moves to the icon medallion, where the tone colours a glyph
 * rather than text: non-text UI needs 3:1, the glyph is `aria-hidden`, and the
 * severity is stated in words beside it. The label and the action link keep
 * their own colours on a neutral ground, where both were measured.
 */
const SEVERITY_CHROME = {
  danger: {
    label: "Danger",
    frame: "border-topos-line bg-topos-surface",
    medallion: "bg-topos-danger-soft",
    accent: "text-topos-danger",
  },
  warning: {
    label: "Warning",
    frame: "border-topos-line bg-topos-surface",
    medallion: "bg-topos-warning-soft",
    accent: "text-topos-warning",
  },
};

function AttentionItem({ id, severity }) {
  const presentation = INDICATOR_PRESENTATION[id];
  if (!presentation) return null;

  const chrome = SEVERITY_CHROME[severity];
  const Icon = presentation.icon;

  return (
    <li
      className={`flex flex-col gap-2 rounded-topos-2 border p-3 sm:flex-row sm:items-center sm:gap-3 ${chrome.frame}`}
    >
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-topos-2 ${chrome.medallion}`}
      >
        <Icon aria-hidden="true" className={`size-4 ${chrome.accent}`} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[10px] font-semibold tracking-[0.08em] text-topos-ink uppercase">
          {chrome.label}
        </span>
        <span className="text-xs font-medium text-topos-ink">
          {presentation.title(severity)}
        </span>
      </div>
      {/*
        Every indicator carries a destination, so this is a link rather than a
        link-or-statement pair. An indicator with no view to reach would need
        that branch back; keeping it while no indicator can reach it would leave
        the component claiming a state it cannot produce.
      */}
      <Link
        href={presentation.href}
        className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-topos-brand-text hover:underline"
      >
        {presentation.action}
        <ArrowRight aria-hidden="true" className="size-3" />
      </Link>
    </li>
  );
}

export function AttentionBand({ values = {} }) {
  const { state, items, unmeasured } = attentionState(values);

  if (state === "attention") {
    return (
      <div className="flex flex-col gap-3">
        <SectionLabel />
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <AttentionItem key={item.id} {...item} />
          ))}
        </ul>
        {unmeasured > 0 && (
          <p className="text-[11px] text-topos-ink-subtle">
            {unmeasured === 1
              ? "1 further indicator could not be measured."
              : `${unmeasured} further indicators could not be measured.`}{" "}
            They are not counted as either a problem or a reassurance.
          </p>
        )}
      </div>
    );
  }

  if (state === "clear") {
    return (
      <div className="flex flex-col gap-3">
        <SectionLabel />
        <p className="flex items-center gap-2 rounded-topos-2 border border-topos-success/30 bg-topos-success-soft p-3 text-xs font-medium text-topos-ink">
          <ShieldCheck
            aria-hidden="true"
            className="size-4 text-topos-success"
          />
          No indicator needs attention.
        </p>
      </div>
    );
  }

  if (state === "partial") {
    return (
      <div className="flex flex-col gap-3">
        <SectionLabel />
        <p className="flex items-center gap-2 rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-3 text-xs text-topos-ink-muted">
          <Info aria-hidden="true" className="size-4 shrink-0" />
          Nothing measured needs attention, but {unmeasured}{" "}
          {unmeasured === 1 ? "indicator" : "indicators"} could not be read.
        </p>
      </div>
    );
  }

  // `unavailable`: no indicator could be measured. This is deliberately not the
  // all-clear branch - "we could not ask" is not "nothing is wrong".
  return (
    <div className="flex flex-col gap-3">
      <SectionLabel />
      <p className="flex items-center gap-2 rounded-topos-2 border border-dashed border-topos-line bg-topos-surface-sunken p-3 text-xs text-topos-ink-muted">
        <Info aria-hidden="true" className="size-4 shrink-0" />
        Indicators unavailable: the platform aggregate could not be retrieved,
        so nothing here is reported as healthy or as a problem.
      </p>
    </div>
  );
}

function SectionLabel() {
  return (
    <h2
      id="attention-heading"
      className="text-[11px] font-semibold tracking-[0.12em] text-topos-ink-subtle uppercase"
    >
      Needs attention
    </h2>
  );
}
