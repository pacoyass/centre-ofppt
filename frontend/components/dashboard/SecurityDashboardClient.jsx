"use client";

import { formatDistanceToNow } from "date-fns";
import {
  Activity,
  Clock,
  Fingerprint,
  Globe,
  Key,
  Laptop,
  MapPin,
  Monitor,
  ShieldAlert,
  Smartphone,
  User as UserIcon,
} from "lucide-react";

import { AddPasskeyButton } from "@/components/dashboard/AddPasskeyButton";
import { DeletePasskeyButton } from "@/components/dashboard/DeletePasskeyButton";
import { MfaSettingsCard } from "@/components/dashboard/MfaSettingsCard";
import { PushNotificationsCard } from "@/components/dashboard/PushNotificationsCard";
import { RevokeButton } from "@/components/dashboard/RevokeButton";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/ui/status-pill";

/**
 * The self-service security surface, shared by `/account`, `/admin`,
 * `/teacher` and `/superadmin`.
 *
 * ## Why this file was rewritten, and what that means
 *
 * `app/superadmin/security/page.jsx` carried a **BLOCKED** note: this component
 * rendered landing-page chrome — `min-h-screen`, animated blur orbs, a
 * `text-4xl md:text-5xl` headline, gradient text, `backdrop-blur-2xl`,
 * `rounded-3xl` and entrance animations — none of which matched the console it
 * rendered inside, and restyling it there would have changed three other role
 * areas. Slice 4 is the change that is allowed to touch it, because the teacher
 * security page **is** this component: there is no teacher-only markup to target.
 *
 * So four consoles change together. Their data flow, props, gates and error
 * behaviour are untouched — only the presentation is.
 *
 * Specifically removed: the component no longer paints its own page background
 * (it renders inside `WorkspaceShell`'s `<main>`, which already provides the
 * canvas, so `min-h-screen` produced a second, taller canvas inside the first);
 * the decorative blurred gradient orbs and the gradient headline; every
 * `backdrop-blur`, `rounded-3xl` and entrance animation; `overflow-x-hidden`,
 * which hid overflow instead of preventing it; and `max-w-7xl`, which fought the
 * shell's own width token.
 *
 * Also corrected: the eyebrow said **"Identity Center"** — the account console's
 * name — while the page rendered under "Teacher Area" in the topbar. The shared
 * component does not know which console it is in, so it no longer claims one.
 *
 * The **Security Score stays**, including its arithmetic, because removing a
 * product feature is not a redesign. It is presented honestly as a self-check
 * over two facts this page actually knows, rather than as a server-issued score.
 */
function calculateSecurityScore(user, passkeys) {
  let score = 30;
  if (user.mfaEnabled) score += 40;
  if (passkeys.length > 0) score += 30;
  return Math.min(score, 100);
}

/** Deterministic device label. Falls back rather than guessing. */
function parseOS(ua) {
  if (!ua) return "Unknown device";
  if (ua.includes("Windows")) return "Windows PC";
  if (ua.includes("Mac OS")) return "MacBook / iMac";
  if (ua.includes("Linux")) return "Linux device";
  if (ua.includes("Android")) return "Android phone";
  if (ua.includes("iPhone")) return "iPhone";
  return "Remote device";
}

/** The dot beside a log entry. Tone carries meaning, never decoration. */
function getLogColor(type) {
  const t = type?.toLowerCase() || "";
  if (t.includes("login")) return "bg-topos-success";
  if (t.includes("fail")) return "bg-topos-danger";
  if (t.includes("logout")) return "bg-topos-line-strong";
  if (t.includes("mfa")) return "bg-topos-info";
  if (t.includes("passkey")) return "bg-topos-info";
  return "bg-topos-brand";
}

/** `12 mars 2026` in the business timezone, not a machine-local format. */
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "medium",
    timeZone: "Africa/Casablanca",
  }).format(date);
}

function formatRelative(value) {
  if (!value) return "Unknown";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return formatDistanceToNow(date, { addSuffix: true });
}

/**
 * A-1-i: a failed fetch must never be rendered as an empty (successful) state.
 *
 * Deliberately **not** `role="alert"`: up to four of these can render at once
 * when the backend is down, and four live-region announcements is worse for a
 * screen-reader user than one quiet, clearly-worded panel.
 */
function ResourceUnavailable({ label }) {
  return (
    <div className="flex items-start gap-3 rounded-topos-2 border border-topos-warning/40 bg-topos-warning-soft px-4 py-3 text-xs/relaxed text-topos-ink">
      <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p>
        {label} could not be loaded from the server. Reload to try again — this
        is a connection problem, not an empty state.
      </p>
    </div>
  );
}

export default function SecurityDashboardClient({
  user,
  logs,
  sessions,
  passkeys,
  errors = {},
  roles = [],
}) {
  if (!user) return null;

  const securityScore = calculateSecurityScore(user, passkeys);
  // A failed passkey fetch must not be scored as "no passkeys registered".
  const securityScoreAvailable = !errors.passkeys;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Security"
        description="Your active sessions, your passkeys, and the events recorded on this account. You can end a session or remove a key at any time."
      />

      <StatGrid columns={3}>
        <StatTile
          label="Security score"
          value={securityScoreAvailable ? `${securityScore}%` : null}
          hint={
            securityScoreAvailable
              ? "A self-check over two facts below: MFA enabled and at least one passkey"
              : "Not available while passkeys could not be loaded"
          }
        />
        <StatTile
          label="Active sessions"
          value={errors.sessions ? null : sessions.length}
          hint="Devices currently signed in"
        />
        <StatTile
          label="Passkeys"
          value={errors.passkeys ? null : passkeys.length}
          hint="Hardware keys and biometrics"
        />
      </StatGrid>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-topos-line px-4 py-3">
              <h2 className="flex items-center gap-2 font-topos-display text-sm font-semibold text-topos-ink">
                <Monitor
                  aria-hidden="true"
                  className="size-4 text-topos-ink-subtle"
                />
                Active sessions
              </h2>
              <StatusPill
                tone={errors.sessions ? "warning" : "neutral"}
                size="sm"
                className="tabular-nums"
              >
                {errors.sessions ? "Unavailable" : `${sessions.length} devices`}
              </StatusPill>
            </div>

            {errors.sessions ? (
              <CardContent className="pt-4">
                <ResourceUnavailable label="Active sessions" />
              </CardContent>
            ) : sessions.length === 0 ? (
              <CardContent className="pt-4">
                <p className="text-sm text-topos-ink-muted">
                  No active sessions reported.
                </p>
              </CardContent>
            ) : (
              <div className="divide-y divide-topos-line">
                {sessions.map((session) => (
                  <div
                    key={session.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-4"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-topos-2 border border-topos-line bg-topos-surface-sunken">
                        {session.userAgent?.toLowerCase().includes("mobi") ? (
                          <Smartphone
                            aria-hidden="true"
                            className="size-5 text-topos-ink-muted"
                          />
                        ) : (
                          <Laptop
                            aria-hidden="true"
                            className="size-5 text-topos-ink-muted"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium text-topos-ink">
                            {parseOS(session.userAgent)}
                          </p>
                          {session.isCurrent ? (
                            <StatusPill tone="success" size="sm">
                              This device
                            </StatusPill>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-topos-ink-subtle">
                          <span className="flex items-center gap-1">
                            <Globe aria-hidden="true" className="size-3" />
                            {session.lastIp || "—"}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock aria-hidden="true" className="size-3" />
                            <span className="tabular-nums">
                              {formatRelative(session.lastLoginAt)}
                            </span>
                          </span>
                        </div>
                      </div>
                    </div>
                    <RevokeButton
                      deviceId={session.id}
                      isCurrent={session.isCurrent}
                    />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-topos-line px-4 py-3">
              <h2 className="flex items-center gap-2 font-topos-display text-sm font-semibold text-topos-ink">
                <Key
                  aria-hidden="true"
                  className="size-4 text-topos-ink-subtle"
                />
                Security keys (passkeys)
              </h2>
              <AddPasskeyButton />
            </div>

            <CardContent className="pt-4">
              {errors.passkeys ? (
                <ResourceUnavailable label="Passkeys" />
              ) : passkeys.length === 0 ? (
                <div className="rounded-topos-2 border border-dashed border-topos-line-strong px-4 py-10 text-center">
                  <Fingerprint
                    aria-hidden="true"
                    className="mx-auto mb-3 size-8 text-topos-ink-subtle"
                  />
                  <p className="text-sm text-topos-ink-muted">
                    No passkeys registered yet.
                  </p>
                  <p className="mt-1 text-xs text-topos-ink-subtle">
                    Add a hardware key or a biometric passkey to sign in without
                    a password.
                  </p>
                </div>
              ) : (
                <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {passkeys.map((pk) => (
                    <li
                      key={pk.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-topos-2 border border-topos-line bg-topos-surface-sunken px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-topos-2 border border-topos-info/30 bg-topos-info-soft">
                          <Fingerprint
                            aria-hidden="true"
                            className="size-4 text-topos-info"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-topos-ink">
                            {pk.name || "Hardware key"}
                          </p>
                          <p className="mt-0.5 text-xs text-topos-ink-subtle tabular-nums">
                            Added {formatDate(pk.createdAt)}
                          </p>
                        </div>
                      </div>
                      <DeletePasskeyButton passkeyId={pk.id} />
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardContent className="space-y-3 pt-4">
              <div className="flex items-center gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-topos-2 border border-topos-line bg-topos-surface-sunken">
                  <UserIcon
                    aria-hidden="true"
                    className="size-5 text-topos-ink"
                  />
                </div>
                <div className="min-w-0">
                  <p className="truncate font-medium text-topos-ink">
                    {user.name}
                  </p>
                  <p className="truncate text-xs text-topos-ink-muted">
                    {user.email}
                  </p>
                </div>
              </div>

              {roles.length > 0 ? (
                <ul className="flex flex-wrap gap-1.5">
                  {roles.map((role) => (
                    <li key={role}>
                      <StatusPill tone="neutral" size="sm">
                        {role}
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              ) : null}

              <dl className="divide-y divide-topos-line border-t border-topos-line pt-1 text-sm">
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-topos-ink-muted">Passkeys</dt>
                  <dd className="font-medium tabular-nums">
                    {errors.passkeys ? "Unavailable" : passkeys.length}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 py-2">
                  <dt className="text-topos-ink-muted">Multi-factor auth</dt>
                  <dd className="font-medium">
                    {user.mfaEnabled ? "Enabled" : "Not enabled"}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <MfaSettingsCard mfaEnabled={user.mfaEnabled} />

          <PushNotificationsCard />

          <Card>
            <div className="flex items-center gap-2 border-b border-topos-line px-4 py-3">
              <Activity
                aria-hidden="true"
                className="size-4 text-topos-ink-subtle"
              />
              <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
                Recent events
              </h2>
            </div>
            <CardContent className="pt-4">
              {errors.logs ? (
                <ResourceUnavailable label="Recent events" />
              ) : logs.length === 0 ? (
                <p className="py-6 text-center text-sm text-topos-ink-subtle">
                  No recent activity recorded.
                </p>
              ) : (
                <ol className="max-h-[22rem] space-y-4 overflow-y-auto">
                  {logs.map((log, i) => (
                    <li key={log.id} className="relative pl-5">
                      {i !== logs.length - 1 ? (
                        <span
                          aria-hidden="true"
                          className="absolute left-[3px] top-4 bottom-[-1rem] w-px bg-topos-line"
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className={`absolute left-0 top-1.5 size-2 rounded-topos-pill border border-topos-canvas ${getLogColor(log.type)}`}
                      />
                      <p className="text-sm font-medium text-topos-ink">
                        {log.action || log.type}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-topos-ink-subtle">
                        <span className="tabular-nums">
                          {formatRelative(log.createdAt)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="flex items-center gap-1">
                          <MapPin aria-hidden="true" className="size-3" />
                          {log.ipAddress || "—"}
                        </span>
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
