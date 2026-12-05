"use client";

import { RefreshCw, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// The values the endpoint accepts. `ALL` is a real filter, not a fallback.
const STATUS_FILTERS = [
  { value: "ALL", label: "All" },
  { value: "DRAFT", label: "Drafts" },
  { value: "PUBLISHED", label: "Published" },
  { value: "ARCHIVED", label: "Archived" },
];

const TYPE_FILTERS = [
  { value: "", label: "Both types" },
  { value: "EXERCISE", label: "Exercise" },
  { value: "EXAM", label: "Exam" },
];

/**
 * Search, status and type filter for the assessment list.
 *
 * Navigations, not mutations, so they use `router.push` and the form's own GET.
 * The `<form>` keeps `method="get"` and carries every control as a real field,
 * so the filters survive even if JavaScript is still loading.
 */
export function AssessmentsToolbar({ status = "ALL", type = "", search = "" }) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const [term, setTerm] = useState(search);

  const buildUrl = ({
    status: nextStatus,
    type: nextType,
    search: nextSearch,
  }) => {
    const params = new URLSearchParams();
    if (nextStatus && nextStatus !== "ALL") params.set("status", nextStatus);
    if (nextType) params.set("type", nextType);
    if (nextSearch) params.set("q", nextSearch);

    const queryString = params.toString();
    return queryString
      ? `/teacher/assessments?${queryString}`
      : "/teacher/assessments";
  };

  const onSubmit = (event) => {
    event.preventDefault();
    router.push(buildUrl({ status, type, search: term.trim() }));
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <search className="w-full sm:max-w-md">
        <form
          action="/teacher/assessments"
          method="get"
          onSubmit={onSubmit}
          className="flex w-full flex-wrap items-center gap-2"
        >
          <input type="hidden" name="status" value={status} />
          {type ? <input type="hidden" name="type" value={type} /> : null}
          <div className="relative min-w-0 flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              name="q"
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder="Search by title"
              aria-label="Search assessments by title"
              className="pl-8"
            />
          </div>
          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
        </form>
      </search>

      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="assessment-type-filter">
          Filter by type
        </label>
        <select
          id="assessment-type-filter"
          defaultValue={type}
          onChange={(event) =>
            router.push(
              buildUrl({
                status,
                type: event.currentTarget.value,
                search: term.trim(),
              }),
            )
          }
          className="h-8 rounded-topos-2 border border-input bg-transparent px-2 text-xs text-foreground"
        >
          {TYPE_FILTERS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>

        <fieldset
          aria-label="Filter assessments by status"
          className="flex flex-wrap items-center gap-1 rounded-topos-2 border border-border p-0.5"
        >
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() =>
                router.push(
                  buildUrl({
                    status: filter.value,
                    type,
                    search: term.trim(),
                  }),
                )
              }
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
