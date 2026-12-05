"use client";

import {
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserX,
  X,
} from "lucide-react";
import { useActionState, useState } from "react";
import {
  addToBlacklistAction,
  removeFromBlacklistAction,
} from "@/actions/superadmin";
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
import { Label } from "@/components/ui/label";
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
 * Security Blacklist.
 *
 * The backend exposes exactly two operations — add an entry and remove one by
 * value. There is no update-expiry endpoint and the entry DTO carries no
 * creator, so neither is offered here.
 */

const TYPE_META = {
  IP: { label: "IP address", tone: "info" },
  FINGERPRINT: { label: "Device hash", tone: "warning" },
  EMAIL_PATTERN: { label: "Email pattern", tone: "info" },
};

const DATE_FORMAT = { month: "short", day: "numeric", year: "numeric" };

function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString("en-US", DATE_FORMAT)
    : "\u2014";
}

function TypeBadge({ type }) {
  const meta = TYPE_META[type] ?? { label: type, tone: "neutral" };
  return (
    <StatusPill tone={meta.tone} size="sm" dot>
      {meta.label}
    </StatusPill>
  );
}

function RemoveButton({ entry }) {
  const [, action, isPending] = useActionState(removeFromBlacklistAction, null);
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Remove entry ${entry.value}`}
        >
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove this entry</DialogTitle>
          <DialogDescription>
            The value will no longer be blocked. Access is restored on the next
            request.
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
            <input type="hidden" name="value" value={entry.value} />
            <Button type="submit" variant="destructive" disabled={isPending}>
              {isPending && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              Remove entry
            </Button>
          </form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function BlacklistClient({ initialEntries }) {
  const [isAdding, setIsAdding] = useState(false);
  const [addState, addAction, addIsPending] = useActionState(
    addToBlacklistAction,
    null,
  );
  const [search, setSearch] = useState("");

  const query = search.toLowerCase();
  const filtered = initialEntries.filter(
    (entry) =>
      entry.value?.toLowerCase().includes(query) ||
      entry.reason?.toLowerCase().includes(query),
  );

  return (
    <div className="flex max-w-topos-wide flex-col gap-5">
      <PageHeader
        eyebrow="Governance"
        title="Security Blacklist"
        description="Review and manage blocked identities or security entries."
        actions={
          <Button
            type="button"
            variant={isAdding ? "outline" : "default"}
            onClick={() => setIsAdding((value) => !value)}
          >
            {isAdding ? (
              <X data-icon="inline-start" />
            ) : (
              <Plus data-icon="inline-start" />
            )}
            {isAdding ? "Cancel" : "Add entry"}
          </Button>
        }
      />

      {isAdding && (
        <form
          action={addAction}
          className="grid grid-cols-1 items-end gap-4 rounded-topos-3 border border-topos-line bg-topos-surface p-4 md:grid-cols-4"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="banType">Entry type</Label>
            <select
              id="banType"
              name="type"
              required
              defaultValue="IP"
              className="h-8 w-full appearance-none rounded-topos-2 border border-topos-line bg-topos-surface-sunken pr-7 pl-2.5 text-xs text-topos-ink outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/50"
            >
              <option value="IP">IP address</option>
              <option value="FINGERPRINT">Device hash (fingerprint)</option>
              <option value="EMAIL_PATTERN">Email / domain pattern</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="targetValue">Blocked value</Label>
            <Input
              type="text"
              id="targetValue"
              name="value"
              required
              placeholder="e.g. 192.168.1.1 or *@spammer.com"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="banReason">Reason</Label>
            <Input
              type="text"
              id="banReason"
              name="reason"
              placeholder="Suspicious login pattern"
            />
          </div>

          <Button type="submit" variant="destructive" disabled={addIsPending}>
            {addIsPending ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <ShieldAlert data-icon="inline-start" />
            )}
            Apply rule
          </Button>

          {addState?.message && (
            <p
              className={
                addState.success
                  ? "text-xs font-medium text-topos-success md:col-span-4"
                  : "text-xs font-medium text-topos-danger md:col-span-4"
              }
            >
              {addState.message}
            </p>
          )}
        </form>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-topos-ink-subtle">
            {initialEntries.length} entr
            {initialEntries.length === 1 ? "y" : "ies"}
          </p>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-topos-ink-subtle"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search blocked values"
              aria-label="Search blacklist"
              className="w-56 pl-8"
            />
          </div>
        </div>

        <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule type</TableHead>
                <TableHead>Blocked value</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Added on</TableHead>
                <TableHead>Expires on</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableEmpty colSpan={6}>
                  <UserX
                    aria-hidden="true"
                    className="mx-auto mb-3 size-6 text-topos-line-strong"
                  />
                  {initialEntries.length === 0
                    ? "The security blacklist is currently empty."
                    : "No entries match this search."}
                </TableEmpty>
              ) : (
                filtered.map((entry) => (
                  <TableRow key={entry.id}>
                    <TableCell>
                      <TypeBadge type={entry.type} />
                    </TableCell>
                    <TableCell className="font-topos-mono text-[13px] text-topos-ink">
                      {entry.value}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-topos-ink-muted">
                      {entry.reason || "\u2014"}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-topos-ink-subtle">
                      {formatDate(entry.createdAt)}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap text-topos-ink-subtle">
                      {entry.expiresAt ? (
                        formatDate(entry.expiresAt)
                      ) : (
                        <StatusPill tone="neutral" size="sm">
                          Permanent
                        </StatusPill>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <RemoveButton entry={entry} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
