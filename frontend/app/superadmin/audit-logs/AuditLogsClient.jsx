"use client";

import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Cpu,
  Database,
  History,
  Search,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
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
import { formatRedactedDetails } from "@/lib/security/audit-redaction";

/**
 * Audit Logs.
 *
 * The endpoint accepts only `page` and `limit`, so filtering is applied to the
 * rows already loaded — it is not presented as server-side filtering.
 */

const DATE_TIME_FORMAT = {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

function actionTone(action) {
  const act = String(action ?? "").toUpperCase();
  if (/(CREATE|REGISTER|SETUP)/.test(act)) return "success";
  if (/(DELETE|REVOKE|BANNED|REMOVE)/.test(act)) return "danger";
  if (/(UPDATE|TOGGLE|CHANGE)/.test(act)) return "info";
  if (/(LOGIN|AUTHENTICATE)/.test(act)) return "warning";
  return "neutral";
}

function LogRow({ log }) {
  const [expanded, setExpanded] = useState(false);
  const details = formatRedactedDetails(log.details);

  return (
    <>
      <TableRow>
        <TableCell>
          <span className="block text-[13px] font-medium text-topos-ink">
            {log.userName ?? "System / Anonymous"}
          </span>
          {log.userEmail && (
            <span className="block text-xs text-topos-ink-subtle">
              {log.userEmail}
            </span>
          )}
        </TableCell>
        <TableCell>
          <StatusPill tone={actionTone(log.action)} size="sm">
            {log.action}
          </StatusPill>
        </TableCell>
        <TableCell className="font-topos-mono text-xs text-topos-ink-muted">
          {log.ipAddress || "\u2014"}
        </TableCell>
        <TableCell className="text-xs whitespace-nowrap text-topos-ink-subtle">
          {log.createdAt
            ? new Date(log.createdAt).toLocaleString("en-US", DATE_TIME_FORMAT)
            : "\u2014"}
        </TableCell>
        <TableCell className="text-right">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-expanded={expanded}
            aria-label={expanded ? "Hide event details" : "Show event details"}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <ChevronUp /> : <ChevronDown />}
          </Button>
        </TableCell>
      </TableRow>

      {expanded && (
        <TableRow>
          <TableCell colSpan={5} className="bg-topos-surface-raised">
            <div className="flex flex-col gap-4 py-2">
              {log.userAgent && (
                <div className="flex flex-col gap-1.5">
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.12em] text-topos-ink-subtle uppercase">
                    <Cpu aria-hidden="true" className="size-3" />
                    User agent
                  </p>
                  <p className="rounded-topos-2 border border-topos-line bg-topos-surface p-2.5 font-topos-mono text-xs break-all text-topos-ink-muted">
                    {log.userAgent}
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.12em] text-topos-ink-subtle uppercase">
                  <Database aria-hidden="true" className="size-3" />
                  Event details
                </p>
                {details ? (
                  <pre className="max-w-full overflow-x-auto rounded-topos-2 border border-topos-line bg-topos-surface p-3 font-topos-mono text-xs text-topos-ink-muted">
                    {details}
                  </pre>
                ) : (
                  <p className="text-xs text-topos-ink-subtle italic">
                    No metadata logged for this event.
                  </p>
                )}
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

export default function AuditLogsClient({ logs, pagination }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [search, setSearch] = useState("");

  const page = parseInt(searchParams.get("page") || "1", 10);

  const handlePageChange = (newPage) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", newPage.toString());
    router.push(`/superadmin/audit-logs?${params.toString()}`);
  };

  const query = search.toLowerCase();
  const filtered = logs.filter(
    (log) =>
      log.action?.toLowerCase().includes(query) ||
      log.userName?.toLowerCase().includes(query) ||
      log.userEmail?.toLowerCase().includes(query) ||
      log.ipAddress?.includes(search),
  );

  return (
    <div className="flex max-w-topos-wide flex-col gap-5">
      <PageHeader
        eyebrow="Governance"
        title="Audit Logs"
        description="Review administrative actions and security-relevant events."
        actions={
          <div className="relative">
            <Search
              aria-hidden="true"
              className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-topos-ink-subtle"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Filter loaded events"
              aria-label="Filter audit logs"
              className="w-56 pl-8"
            />
          </div>
        }
      />

      <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Actor</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>IP address</TableHead>
              <TableHead>Timestamp</TableHead>
              <TableHead className="text-right">Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableEmpty colSpan={5}>
                <History
                  aria-hidden="true"
                  className="mx-auto mb-3 size-6 text-topos-line-strong"
                />
                {logs.length === 0
                  ? "No audit events recorded yet."
                  : "No loaded events match this filter."}
              </TableEmpty>
            ) : (
              filtered.map((log) => <LogRow key={log.id} log={log} />)
            )}
          </TableBody>
        </Table>

        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-between gap-3 border-t border-topos-line bg-topos-surface-raised px-4 py-3">
            <p className="text-xs text-topos-ink-subtle">
              Page <span className="text-topos-ink-muted">{page}</span> of{" "}
              <span className="text-topos-ink-muted">{pagination.pages}</span>{" "}
              &middot; {pagination.total} events
            </p>
            <Pagination className="mx-0 w-auto justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => handlePageChange(page - 1)}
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
                    onClick={() => handlePageChange(page + 1)}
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
