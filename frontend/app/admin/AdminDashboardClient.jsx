"use client";

import {
  Activity,
  AlertTriangle,
  Fingerprint,
  MailCheck,
  Shield,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { AlertPanel } from "@/components/ui/alert-panel";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * `/admin` — the reduced administration panel's overview.
 *
 * ## What the redesign fixed
 *
 * 1. **A control that could not work.** "Manage users" pointed at
 *    `/superadmin/users`. An ADMIN-only account fails
 *    `requireRole(user, ["SUPERADMIN"])` on `/superadmin/**` and is redirected away,
 *    so the panel's one route to its own primary task was a dead end. It now points
 *    at `/admin/users`, which exists and which an ADMIN may open.
 * 2. **A banned colour.** The chart carried a hardcoded `#6366f1` (indigo) for its
 *    stroke, gradient stops and tooltip, plus `rgba(255,255,255,0.04)` gridlines
 *    and `rgba(255,255,255,0.25)` tick labels — the last two invisible in light
 *    mode. The chart is now coloured entirely from tokens through CSS (see the
 *    `.topos-chart` block in `app/globals.css`), because Recharts sets `stroke` and
 *    `stop-color` as SVG **attributes**, which cannot take a `var()` value.
 * 3. **Text below AA.** `text-muted-foreground/20` … `/70` made labels and
 *    timestamps effectively invisible. The token is used at full strength now, on
 *    `topos-ink-muted` / `-subtle`, which are the AA-checked muted inks.
 * 4. **Content invisible until hydration.** Every block was wrapped in a Framer
 *    `motion.div` with `initial="hidden"` (`opacity: 0`), so the server HTML for the
 *    stat grid, charts and recent-users table shipped at zero opacity and only
 *    appeared once JavaScript hydrated. Framer here *was* reduced-motion-safe
 *    (`ConsoleShell` hosts `MotionConfig reducedMotion="user"`), so this is a
 *    robustness defect rather than a motion one, and the entrance animation is gone
 *    rather than replaced.
 * 5. **Hand-rolled chrome.** Raw `<table>` (no `th scope`, no numeric alignment, no
 *    own scroller), a bespoke `rounded-full` role badge, an ad-hoc empty state, an
 *    unrecognised-capability message that did not distinguish "failed" from "empty",
 *    and `toLocaleString()` dates with no locale or timezone.
 *
 * The data contract is untouched: `stats` is read exactly as before, nothing is
 * recomputed on the client, and `stats.recentActivity` / `stats.recentUsers` keep
 * their `?? []`-style tolerance.
 */

/** `jour mois année` in the business timezone, never a machine-local format. */
function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "medium",
    timeZone: "Africa/Casablanca",
  }).format(date);
}

/** `12 mars, 14:30` in the business timezone. */
function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("fr-MA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Casablanca",
  }).format(date);
}

/**
 * Tone expresses the level of privilege, not alarm: the highest role is marked
 * with the brand, the next with info, everything else stays neutral. The previous
 * badge painted SUPERADMIN danger-red, which read as "something is wrong".
 */
const ROLE_TONES = {
  SUPERADMIN: "brand",
  ADMIN: "info",
};

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;

  return (
    <div className="rounded-topos-2 border border-topos-line bg-topos-surface-raised px-3 py-2 text-xs">
      <p className="mb-1 text-topos-ink-subtle">{label}</p>
      {payload.map((entry) => (
        <p
          key={entry.dataKey ?? entry.name}
          className="flex items-center gap-1.5 font-medium text-topos-ink tabular-nums"
        >
          <span
            aria-hidden="true"
            className="size-2 rounded-topos-pill bg-topos-brand"
          />
          {entry.name}: {entry.value}
        </p>
      ))}
    </div>
  );
}

export default function AdminDashboardClient({ user, stats }) {
  if (!stats) {
    // A failed read is not an empty dashboard: the previous version showed a bare
    // "Unable to load" line that was easily read as "there is nothing here".
    return (
      <div className="space-y-6">
        <PageHeader title="Dashboard" />
        <AlertPanel title="Dashboard statistics could not be loaded">
          The request to the server failed, or the endpoint answered with an
          error. This is not an empty dashboard — reload the page to try again.
        </AlertPanel>
      </div>
    );
  }

  const chartData =
    stats.signupsByDay?.length > 0
      ? stats.signupsByDay
      : Array.from({ length: 30 }, (_, i) => {
          const d = new Date();
          d.setDate(d.getDate() - (29 - i));
          return { date: d.toISOString().split("T")[0], count: 0 };
        });

  const recentActivity = stats.recentActivity ?? [];
  const recentUsers = stats.recentUsers ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Admin Panel"
        title={`Welcome, ${user?.name?.trim() || "Admin"}.`}
        description="Platform overview and key metrics."
      />

      <StatGrid columns={6}>
        <StatTile
          label="Total users"
          value={stats.totalUsers ?? null}
          icon={Users}
          hint={`${stats.activeUsers ?? 0} active`}
        />
        <StatTile
          label="New (30d)"
          value={stats.newUsers30d ?? null}
          icon={UserPlus}
          hint={`${stats.newUsers7d ?? 0} in the last 7 days`}
        />
        <StatTile
          label="MFA adoption"
          value={
            stats.mfaAdoptionRate != null ? `${stats.mfaAdoptionRate}%` : null
          }
          icon={Shield}
          hint={`${stats.mfaEnabled ?? 0} users enrolled`}
        />
        <StatTile
          label="Failed logins"
          value={stats.failedLogins24h ?? null}
          icon={AlertTriangle}
          tone={stats.failedLogins24h > 0 ? "warning" : "neutral"}
          hint="Last 24 hours"
        />
        <StatTile
          label="Active sessions"
          value={stats.activeSessions ?? null}
          icon={Fingerprint}
          hint="Currently signed in"
        />
        <StatTile
          label="Email verified"
          value={stats.emailVerified ?? null}
          icon={MailCheck}
          hint={`of ${stats.totalUsers ?? 0} accounts`}
        />
      </StatGrid>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-topos-line px-4 py-3">
              <h2 className="flex items-center gap-2 font-topos-display text-sm font-semibold text-topos-ink">
                <TrendingUp
                  aria-hidden="true"
                  className="size-4 text-topos-ink-subtle"
                />
                User growth, 30 days
              </h2>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {/* `.topos-chart` colours the SVG from tokens; Recharts writes
                `stroke`/`stop-color` as attributes, where `var()` is invalid. */}
            <div className="topos-chart h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={chartData}
                  margin={{ top: 5, right: 5, left: -20, bottom: 0 }}
                  accessibilityLayer
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={(v) => {
                      const d = new Date(v);
                      return `${d.getMonth() + 1}/${d.getDate()}`;
                    }}
                    interval="preserveStartEnd"
                  />
                  <YAxis allowDecimals={false} />
                  <Tooltip content={<CustomTooltip />} />
                  <Area
                    type="monotone"
                    dataKey="count"
                    name="Signups"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-topos-line px-4 py-3">
              <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
                Recent activity
              </h2>
              <Link
                href="/admin/security"
                className="text-xs font-medium text-topos-brand-text hover:underline"
              >
                View all
              </Link>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            {recentActivity.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No activity yet"
                description="Security and account events will appear here as they happen."
              />
            ) : (
              <ul className="max-h-56 divide-y divide-topos-line overflow-y-auto">
                {recentActivity.map((log, i) => (
                  <li
                    key={log.id ?? i}
                    className="flex items-center gap-3 py-2.5 first:pt-0"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-1.5 shrink-0 rounded-topos-pill ${
                        log.action?.includes("SUCCESS") ||
                        log.action === "LOGIN"
                          ? "bg-topos-success"
                          : log.action?.includes("FAIL") ||
                              log.action?.includes("ERROR")
                            ? "bg-topos-danger"
                            : "bg-topos-ink-subtle"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-topos-ink">
                        {log.action ?? "Event"}
                        {log.user?.name ? ` — ${log.user.name}` : ""}
                      </p>
                      <p className="mt-0.5 text-xs text-topos-ink-subtle tabular-nums">
                        {formatDateTime(log.createdAt)}
                        {log.ipAddress ? ` · ${log.ipAddress}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-topos-line px-4 py-3">
            <h2 className="font-topos-display text-sm font-semibold text-topos-ink">
              Recent users
            </h2>
            <Link
              href="/admin/users"
              className="text-xs font-medium text-topos-brand-text hover:underline"
            >
              Manage users
            </Link>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>MFA</TableHead>
                <TableHead>Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recentUsers.length === 0 ? (
                <TableEmpty colSpan={5}>No users yet.</TableEmpty>
              ) : (
                recentUsers.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium text-topos-ink">
                      {u.name || "—"}
                    </TableCell>
                    <TableCell className="text-topos-ink-muted">
                      {u.email || "—"}
                    </TableCell>
                    <TableCell>
                      <StatusPill
                        tone={ROLE_TONES[u.role] ?? "neutral"}
                        size="sm"
                      >
                        {u.role}
                      </StatusPill>
                    </TableCell>
                    <TableCell>
                      <StatusPill
                        tone={u.mfaEnabled ? "success" : "neutral"}
                        size="sm"
                        dot
                      >
                        {u.mfaEnabled ? "On" : "Off"}
                      </StatusPill>
                    </TableCell>
                    <TableCell className="text-topos-ink-muted tabular-nums">
                      {formatDate(u.createdAt)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
