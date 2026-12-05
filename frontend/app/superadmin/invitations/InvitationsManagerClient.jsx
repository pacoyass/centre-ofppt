"use client";

import { Loader2, Mail, RefreshCw, Send, Trash2 } from "lucide-react";
import { useActionState, useMemo, useState } from "react";
import { inviteUserAction, revokeInvitationAction } from "@/actions/superadmin";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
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
 * Invitations.
 *
 * The backend exposes a single unpaginated list, so the status filter below
 * narrows the rows already loaded rather than claiming server-side filtering.
 */

const STATUS_TONES = {
  PENDING: "warning",
  ACCEPTED: "success",
  EXPIRED: "danger",
  REVOKED: "neutral",
};

const STATUS_LABELS = {
  PENDING: "Pending",
  ACCEPTED: "Accepted",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
};

const DATE_FORMAT = { month: "short", day: "numeric", year: "numeric" };

function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString("en-US", DATE_FORMAT)
    : "\u2014";
}

function StatusBadge({ status }) {
  return (
    <StatusPill tone={STATUS_TONES[status] ?? "neutral"} size="sm" dot>
      {STATUS_LABELS[status] ?? status}
    </StatusPill>
  );
}

function RevokeButton({ invitation }) {
  const [, action, isPending] = useActionState(revokeInvitationAction, null);
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Revoke invitation for ${invitation.email}`}
        >
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Revoke this invitation</DialogTitle>
          <DialogDescription>
            The recipient will no longer be able to use this invitation to
            create an account. You can send a new invitation later.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <form action={action}>
            <input type="hidden" name="invitationId" value={invitation.id} />
            <Button type="submit" variant="destructive" disabled={isPending}>
              {isPending && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              Revoke invitation
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResendButton({ invitation }) {
  const [, action, isPending] = useActionState(inviteUserAction, null);
  const canResend = Boolean(invitation.roleId);

  return (
    <form action={action} className="inline-flex">
      <input type="hidden" name="email" value={invitation.email} />
      {invitation.roleId && (
        <input type="hidden" name="roleId" value={invitation.roleId} />
      )}
      <Button
        type="submit"
        variant="ghost"
        size="icon-sm"
        disabled={isPending || !canResend}
        aria-label={
          canResend
            ? `Resend invitation for ${invitation.email}`
            : "Role no longer available"
        }
      >
        {isPending ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <RefreshCw />
        )}
      </Button>
    </form>
  );
}

function InvitationRow({ invitation }) {
  return (
    <TableRow>
      <TableCell>
        <span className="block text-[13px] font-medium text-topos-ink">
          {invitation.email}
        </span>
        <span className="mt-0.5 block text-xs text-topos-ink-subtle">
          {formatDate(invitation.createdAt)}
        </span>
      </TableCell>
      <TableCell>
        <span className="inline-flex rounded-topos-2 border border-topos-line bg-topos-surface-raised px-2 py-0.5 text-xs font-medium text-topos-ink-muted">
          {invitation.roleName}
        </span>
      </TableCell>
      <TableCell>
        <StatusBadge status={invitation.status} />
      </TableCell>
      <TableCell className="text-xs text-topos-ink-subtle">
        {invitation.invitedByName || "\u2014"}
      </TableCell>
      <TableCell className="text-right">
        <span className="inline-flex items-center gap-1">
          {invitation.status === "PENDING" && (
            <RevokeButton invitation={invitation} />
          )}
          {invitation.status === "EXPIRED" && (
            <ResendButton invitation={invitation} />
          )}
          {invitation.status === "ACCEPTED" && (
            <span className="text-xs text-topos-ink-subtle">Joined</span>
          )}
        </span>
      </TableCell>
    </TableRow>
  );
}

export default function InvitationsManagerClient({
  initialInvitations,
  roles,
}) {
  // `null` means the roles read did not happen, which is not the same as a
  // platform without roles.
  const roleOptions = roles ?? [];
  const rolesUnavailable = roles === null;

  const [state, action, isPending] = useActionState(inviteUserAction, null);
  const [statusFilter, setStatusFilter] = useState("ALL");

  const filtered = useMemo(
    () =>
      statusFilter === "ALL"
        ? initialInvitations
        : initialInvitations.filter((i) => i.status === statusFilter),
    [initialInvitations, statusFilter],
  );

  const pendingCount = initialInvitations.filter(
    (i) => i.status === "PENDING",
  ).length;

  return (
    <div className="flex max-w-topos-wide flex-col gap-5">
      <PageHeader
        eyebrow="Identity & Access"
        title="Invitations"
        description="Track and manage account invitations."
      />

      <div className="rounded-topos-3 border border-topos-line bg-topos-surface p-4">
        <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-topos-ink">
          <Send aria-hidden="true" className="size-4 text-topos-ink-subtle" />
          Send invitation
        </p>
        <form
          action={action}
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          <div className="flex-1">
            <Input
              type="email"
              name="email"
              required
              placeholder="name@example.com"
              aria-label="Recipient email address"
            />
          </div>
          <div className="relative sm:w-44">
            <select
              name="roleId"
              required
              defaultValue=""
              disabled={rolesUnavailable}
              aria-label="Role for the invited account"
              className="h-8 w-full appearance-none rounded-topos-2 border border-topos-line bg-topos-surface-sunken pr-7 pl-2.5 text-xs text-topos-ink outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              <option value="" disabled>
                {rolesUnavailable ? "Role list unavailable" : "Select role"}
              </option>
              {roleOptions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" disabled={isPending}>
            {isPending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Send data-icon="inline-start" />
            )}
            Send invitation
          </Button>
        </form>

        {state?.message && (
          <p
            className={
              state.success
                ? "mt-3 text-xs font-medium text-topos-success"
                : "mt-3 text-xs font-medium text-topos-danger"
            }
          >
            {state.message}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-topos-ink-subtle">
            {initialInvitations.length} invitation
            {initialInvitations.length !== 1 ? "s" : ""} &middot; {pendingCount}{" "}
            pending
          </p>
          <label className="flex items-center gap-2 text-xs text-topos-ink-subtle">
            Status
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-8 appearance-none rounded-topos-2 border border-topos-line bg-topos-surface-sunken pr-7 pl-2.5 text-xs text-topos-ink outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50"
            >
              <option value="ALL">All statuses</option>
              {Object.entries(STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Recipient</TableHead>
                <TableHead>Intended role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Invited by</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableEmpty colSpan={5}>
                  <Mail
                    aria-hidden="true"
                    className="mx-auto mb-3 size-6 text-topos-line-strong"
                  />
                  {initialInvitations.length === 0
                    ? "No invitations yet."
                    : "No invitations match this status."}
                </TableEmpty>
              ) : (
                filtered.map((invitation) => (
                  <InvitationRow key={invitation.id} invitation={invitation} />
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
