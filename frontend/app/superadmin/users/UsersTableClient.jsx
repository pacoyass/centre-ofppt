"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  resendVerificationAction,
  sendMfaReminderAction,
  toggleUserStatusAction,
  updateUserRoleAction,
} from "@/actions/superadmin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/components/ui/pagination";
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
import { monogramInitial } from "@/lib/monogram";
import { cn } from "@/lib/utils";

const DATE_FORMAT = { month: "short", day: "numeric", year: "numeric" };

function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString("en-US", DATE_FORMAT)
    : "\u2014";
}

/**
 * Identity avatar.
 *
 * The per-user gradients are deliberately NOT mapped to semantic tokens: they
 * encode identity, not status, and reusing success/warning/info would make an
 * avatar imply a state its user does not have.
 *
 * The initial uses `text-topos-on-brand` — the on-colour token — because the
 * gradient is a mid-tone in both themes and `text-topos-ink` is dark in light
 * mode, which left the letter at low contrast on it.
 */
const AVATAR_GRADIENTS = [
  "from-blue-500 to-indigo-600",
  "from-emerald-500 to-teal-600",
  "from-orange-500 to-rose-600",
  "from-pink-500 to-indigo-600",
];

function Avatar({ name, email }) {
  const letter = monogramInitial(name, email);
  const gradient =
    AVATAR_GRADIENTS[letter.charCodeAt(0) % AVATAR_GRADIENTS.length];

  return (
    // Decorative: the name is rendered as text immediately beside it.
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-topos-pill bg-gradient-to-br text-xs font-bold text-topos-on-brand",
        gradient,
      )}
    >
      {letter}
    </span>
  );
}

function StatusMarker({ isActive }) {
  return (
    <StatusPill tone={isActive ? "success" : "danger"} size="sm" dot>
      {isActive ? "Active" : "Suspended"}
    </StatusPill>
  );
}

function UserRow({ user, roles }) {
  // `null` means the roles read did not happen, which is not the same as a
  // platform without roles: the picker says so instead of offering nothing.
  const assignableRoles = roles ?? [];
  const rolesUnavailable = roles === null;
  const [roleState, roleAction, isRolePending] = useActionState(
    updateUserRoleAction,
    null,
  );
  const [statusState, statusAction, isStatusPending] = useActionState(
    toggleUserStatusAction,
    null,
  );
  const [verificationState, verificationAction, isVerificationPending] =
    useActionState(resendVerificationAction, null);
  const [mfaState, mfaAction, isMfaPending] = useActionState(
    sendMfaReminderAction,
    null,
  );

  useEffect(() => {
    if (roleState?.success) {
      toast.success(`Role updated for ${user.name || user.email}`);
    } else if (roleState?.message) {
      toast.error(roleState.message);
    }
  }, [roleState, user.name, user.email]);

  useEffect(() => {
    if (statusState?.success) {
      toast.success(`Status updated for ${user.name || user.email}`);
    } else if (statusState?.message) {
      toast.error(statusState.message);
    }
  }, [statusState, user.name, user.email]);

  // The copy is the backend's, for both outcomes. On success it says "queued for
  // delivery" rather than "sent", because that is all the request can establish;
  // on failure it names the actual reason (already verified, already reminded in
  // the last 24 hours, notifications unavailable) instead of a generic error.
  useEffect(() => {
    if (verificationState?.success) {
      toast.success(verificationState.message);
    } else if (verificationState?.message) {
      toast.error(verificationState.message);
    }
  }, [verificationState]);

  useEffect(() => {
    if (mfaState?.success) {
      toast.success(mfaState.message);
    } else if (mfaState?.message) {
      toast.error(mfaState.message);
    }
  }, [mfaState]);

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-3">
          <Avatar name={user.name} email={user.email} />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-topos-ink">
              {user.name?.trim() || "\u2014"}
            </p>
            <p className="truncate text-xs text-topos-ink-subtle">
              {user.email}
            </p>
          </div>
        </div>
      </TableCell>

      <TableCell>
        {/*
          Native select kept on purpose: it is the form control that actually
          submits `roleId` through requestSubmit(), and the ratified Select
          primitive cannot be used here without importing a shadowed menu
          surface (see task.md — §D.5 conflict).
        */}
        <form action={roleAction} className="flex items-center gap-2">
          <input type="hidden" name="userId" value={user.id} />
          <div className="relative">
            <select
              key={user.roleId || "no-role"}
              name="roleId"
              defaultValue={user.roleId || ""}
              onChange={(event) => event.target.form.requestSubmit()}
              disabled={isRolePending || rolesUnavailable}
              className="h-8 cursor-pointer appearance-none rounded-topos-2 border border-topos-line bg-topos-surface-sunken pr-7 pl-3 text-[13px] text-topos-ink transition-colors hover:border-topos-line-strong focus:outline-none focus-visible:ring-1 focus-visible:ring-topos-focus disabled:opacity-50"
            >
              <option value="" disabled>
                {rolesUnavailable ? "Role list unavailable" : "Select role"}
              </option>
              {assignableRoles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                </option>
              ))}
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-topos-ink-subtle"
            />
          </div>
          {isRolePending && (
            <Loader2
              aria-hidden="true"
              className="size-3.5 animate-spin text-topos-ink-subtle"
            />
          )}
        </form>
      </TableCell>

      <TableCell>
        <StatusMarker isActive={user.isActive} />
      </TableCell>

      <TableCell className="whitespace-nowrap">
        {user.mfaEnabled ? (
          <span className="font-medium text-topos-success">Enabled</span>
        ) : (
          <span className="text-topos-ink-subtle">Disabled</span>
        )}
      </TableCell>

      <TableCell className="whitespace-nowrap">
        {user.emailVerified ? (
          // The column carries *when*, not just whether: `emailVerified` is a
          // nullable timestamp, and the console is the place that answers which
          // addresses are still unverified.
          <span className="font-medium text-topos-success">
            <time dateTime={user.emailVerified}>
              {formatDate(user.emailVerified)}
            </time>
          </span>
        ) : (
          <span className="text-topos-ink-subtle">Unverified</span>
        )}
      </TableCell>

      <TableCell className="whitespace-nowrap text-topos-ink-subtle">
        {formatDate(user.createdAt)}
      </TableCell>

      <TableCell className="text-right">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/*
            A reminder is offered only where the backend would accept it: an
            active account that still needs the thing being reminded about. A
            suspended account answers 409, and so does an account that has
            already verified its address or already enabled 2FA, so none of them
            gets a button that can only fail.

            The 24-hour cooldown is deliberately not a condition here: it is
            derived server-side from the audit trail and is not part of this
            payload, so offering a button the server may refuse beats guessing a
            state the page cannot know. The refusal arrives as a 429 whose
            message says so.
          */}
          {user.isActive && !user.emailVerified && (
            <form action={verificationAction}>
              <input type="hidden" name="userId" value={user.id} />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={isVerificationPending}
                aria-label={`Resend the verification email to ${user.email}`}
              >
                {isVerificationPending ? (
                  <>
                    <Loader2 aria-hidden="true" className="animate-spin" />
                    <span className="sr-only">Queueing the email...</span>
                  </>
                ) : (
                  "Resend verification"
                )}
              </Button>
            </form>
          )}

          {user.isActive && !user.mfaEnabled && (
            <form action={mfaAction}>
              <input type="hidden" name="userId" value={user.id} />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={isMfaPending}
                aria-label={`Send a two-factor reminder to ${user.email}`}
              >
                {isMfaPending ? (
                  <>
                    <Loader2 aria-hidden="true" className="animate-spin" />
                    <span className="sr-only">Queueing the reminder...</span>
                  </>
                ) : (
                  "Remind 2FA"
                )}
              </Button>
            </form>
          )}

          <form action={statusAction}>
            <input type="hidden" name="userId" value={user.id} />
            <input
              type="hidden"
              name="isActive"
              value={(!user.isActive).toString()}
            />
            <Button
              type="submit"
              size="sm"
              variant={user.isActive ? "destructive" : "default"}
              disabled={isStatusPending}
            >
              {isStatusPending ? (
                <>
                  <Loader2 aria-hidden="true" className="animate-spin" />
                  <span className="sr-only">Updating status…</span>
                </>
              ) : user.isActive ? (
                "Suspend"
              ) : (
                "Activate"
              )}
            </Button>
          </form>
        </div>
      </TableCell>
    </TableRow>
  );
}

const FILTER_CLASSES =
  "h-8 appearance-none rounded-topos-2 border border-topos-line bg-topos-surface-sunken pr-7 pl-2.5 text-xs text-topos-ink outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50";

/** The query-string keys this table filters on, all applied by the backend. */
const FILTER_KEYS = [
  "search",
  "roleName",
  "isActive",
  "mfaEnabled",
  "emailVerified",
];

/**
 * One filter control. Its value is read from the URL and written back to it, so
 * what the control shows is always what the rows on screen were filtered by -
 * never a local selection the server has not answered yet.
 */
function FilterSelect({ label, value, options, onChange }) {
  return (
    <label className="flex items-center gap-2 text-xs text-topos-ink-subtle">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={FILTER_CLASSES}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function UsersTableClient({ initialUsers, pagination, roles }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const page = Number.parseInt(searchParams.get("page") || "1", 10) || 1;
  const search = searchParams.get("search") ?? "";
  // The URL is what the server filtered on, so the box holds a draft until it is
  // submitted and must not claim to describe the rows already on screen.
  const [searchDraft, setSearchDraft] = useState(search);

  /**
   * Every filter change travels through the URL, because the backend applies
   * them. `page` is dropped: page 3 of the old filter is not page 3 of the new
   * one, and keeping it would show an empty page that looks like no matches.
   */
  const applyFilter = (key, value) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === null || value === "" || value === "ALL") params.delete(key);
    else params.set(key, value);
    params.delete("page");
    const query = params.toString();
    router.push(query ? `/superadmin/users?${query}` : "/superadmin/users");
  };

  const goToPage = (next) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", String(next));
    router.push(`/superadmin/users?${params.toString()}`);
  };

  // The role options come from the roles read, not from the rows on screen: a
  // page of fifty accounts need not contain every role the platform defines, and
  // a filter built from the page would silently omit options.
  const roleOptions = Array.isArray(roles)
    ? [...new Set(roles.map((role) => role.name).filter(Boolean))].sort()
    : [];

  const statusValue =
    searchParams.get("isActive") === "true"
      ? "ACTIVE"
      : searchParams.get("isActive") === "false"
        ? "SUSPENDED"
        : "ALL";

  const narrowed = FILTER_KEYS.some((key) => searchParams.get(key));

  // `null` is "the count could not be read", which is not zero and not the size
  // of this page: the page size is `initialUsers.length` at most.
  const total = pagination?.total ?? null;

  return (
    <div className="flex max-w-topos-wide flex-col gap-5">
      <PageHeader
        eyebrow="Identity & Access"
        title="Users"
        description="Manage platform accounts, access and account status."
        actions={
          <form
            className="relative"
            onSubmit={(event) => {
              event.preventDefault();
              applyFilter("search", searchDraft.trim());
            }}
          >
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-topos-ink-subtle"
            />
            <Input
              type="search"
              aria-label="Search users"
              placeholder="Search, then press Enter"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              className="w-56 pl-9"
            />
          </form>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-topos-ink-subtle">
          {total === null
            ? "Account count unavailable"
            : narrowed
              ? `${initialUsers.length} of ${total} matching account${total === 1 ? "" : "s"}`
              : `${total} account${total === 1 ? "" : "s"}`}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <FilterSelect
            label="Role"
            value={searchParams.get("roleName") ?? "ALL"}
            options={[
              ["ALL", "All roles"],
              ...roleOptions.map((name) => [name, name]),
            ]}
            onChange={(value) => applyFilter("roleName", value)}
          />
          <FilterSelect
            label="Status"
            value={statusValue}
            options={[
              ["ALL", "All statuses"],
              ["ACTIVE", "Active"],
              ["SUSPENDED", "Suspended"],
            ]}
            onChange={(value) =>
              applyFilter(
                "isActive",
                value === "ALL" ? null : value === "ACTIVE" ? "true" : "false",
              )
            }
          />
          <FilterSelect
            label="2FA"
            value={searchParams.get("mfaEnabled") ?? "ALL"}
            options={[
              ["ALL", "Any"],
              ["true", "Enabled"],
              ["false", "Disabled"],
            ]}
            onChange={(value) => applyFilter("mfaEnabled", value)}
          />
          <FilterSelect
            label="Verified"
            value={searchParams.get("emailVerified") ?? "ALL"}
            options={[
              ["ALL", "Any"],
              ["true", "Verified"],
              ["false", "Unverified"],
            ]}
            onChange={(value) => applyFilter("emailVerified", value)}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>2FA</TableHead>
              <TableHead>Verified</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {initialUsers.length === 0 ? (
              <TableEmpty colSpan={7}>
                {narrowed
                  ? "No accounts match these filters."
                  : "No users found."}
              </TableEmpty>
            ) : (
              initialUsers.map((user) => (
                <UserRow key={user.id} user={user} roles={roles} />
              ))
            )}
          </TableBody>
        </Table>

        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-between gap-3 border-t border-topos-line bg-topos-surface-raised px-4 py-3">
            <p className="text-xs text-topos-ink-subtle">
              Page <span className="text-topos-ink-muted">{page}</span> of{" "}
              <span className="text-topos-ink-muted">{pagination.pages}</span>{" "}
              &middot; {pagination.total} account
              {pagination.total === 1 ? "" : "s"}
            </p>
            <Pagination className="mx-0 w-auto justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => goToPage(page - 1)}
                  >
                    <ChevronLeft data-icon="inline-start" />
                    Previous
                  </Button>
                </PaginationItem>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page >= pagination.pages}
                    onClick={() => goToPage(page + 1)}
                  >
                    Next
                    <ChevronRight data-icon="inline-end" />
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        )}
      </div>
    </div>
  );
}
