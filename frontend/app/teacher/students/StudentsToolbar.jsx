"use client";

import { RefreshCw, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// The four values the endpoint accepts. `ALL` is a real filter, not a fallback:
// it is how a caller asks for history (BR-2.6), exactly as on the class roster.
const FILTERS = [
  { value: "ACTIVE", label: "Active" },
  { value: "WITHDRAWN", label: "Withdrawn" },
  { value: "COMPLETED", label: "Completed" },
  { value: "ALL", label: "All" },
];

/**
 * Search and status filter for the student list.
 *
 * These are navigations, not mutations, so they use `router.push` / the form's
 * own GET rather than a Server Action. The `<form>` keeps `method="get"` and a
 * hidden `status` field, so the filter survives even if JavaScript is still
 * loading — the SPA path is an enhancement, not a requirement.
 *
 * The search field names the contract the endpoint implements: first name, last
 * name and student number. Email is displayed in the table but is not part of
 * the search predicate, so the placeholder promises exactly what matches.
 */
export function StudentsToolbar({ status = "ACTIVE", search = "" }) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const [term, setTerm] = useState(search);

  const buildUrl = (nextStatus, nextSearch) => {
    const params = new URLSearchParams();
    if (nextStatus && nextStatus !== "ACTIVE") params.set("status", nextStatus);
    if (nextSearch) params.set("q", nextSearch);

    const queryString = params.toString();
    return queryString
      ? `/teacher/students?${queryString}`
      : "/teacher/students";
  };

  const onSubmit = (event) => {
    event.preventDefault();
    router.push(buildUrl(status, term.trim()));
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <search className="w-full sm:max-w-md">
        <form
          action="/teacher/students"
          method="get"
          onSubmit={onSubmit}
          className="flex w-full items-center gap-2"
        >
          <input type="hidden" name="status" value={status} />
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              name="q"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="Search by name or student number"
              aria-label="Search students by name or student number"
              className="pl-8"
            />
          </div>
          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
        </form>
      </search>

      <div className="flex flex-wrap items-center gap-2">
        <fieldset
          aria-label="Filter students by enrollment status"
          className="flex flex-wrap items-center gap-1 rounded-topos-2 border border-border p-0.5"
        >
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => router.push(buildUrl(filter.value, term.trim()))}
              aria-pressed={status === filter.value}
              className={
                status === filter.value
                  ? "rounded-topos-1 bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                  : "rounded-topos-1 px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              }
            >
              {filter.label}
            </button>
          ))}
        </fieldset>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isRefreshing}
          onClick={() => startRefresh(() => router.refresh())}
        >
          <RefreshCw
            className={
              isRefreshing ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
            }
          />
          {isRefreshing ? "Refreshing..." : "Refresh"}
        </Button>
      </div>
    </div>
  );
}
