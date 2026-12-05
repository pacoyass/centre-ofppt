"use client";

import { RefreshCw, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const FILTERS = [
  { value: "ACTIVE", label: "Active" },
  { value: "ARCHIVED", label: "Archived" },
  { value: "ALL", label: "All" },
];

// Mirrors the backend's `CLASS_SORT_FIELDS`; the labels are what a teacher reads.
const SORTS = [
  { value: "createdAt", label: "Created" },
  { value: "name", label: "Name" },
  { value: "students", label: "Students" },
];

// Mirrors the backend's `CLASS_ORDERS`.
const ORDERS = [
  { value: "desc", label: "Descending" },
  { value: "asc", label: "Ascending" },
];

const DEFAULT_SORT = "createdAt";
const DEFAULT_ORDER = "desc";

/** Native controls sit beside the shared `Input`, so they borrow its tokens. */
const SELECT_CLASS =
  "h-8 rounded-topos-2 border border-input bg-transparent px-2 text-xs text-foreground";

/**
 * Search, status filter, ordering and manual refresh for the class list.
 *
 * These are navigations, not mutations, so they use `router.push` / the form's
 * own GET rather than a Server Action. The `<form>` keeps `method="get"` and
 * carries every control as a real field, so search, status, sort and order all
 * survive even if JavaScript is still loading — the SPA path is an enhancement,
 * not a requirement.
 *
 * That requirement is why the two ordering controls are native `<select>`
 * elements instead of the Radix `Select` primitive: a custom listbox needs
 * JavaScript to put a value in the form at all, which would quietly break the
 * no-JS path this toolbar promises.
 */
export function ClassesToolbar({
  status = "ACTIVE",
  search = "",
  sort = DEFAULT_SORT,
  order = DEFAULT_ORDER,
}) {
  const router = useRouter();
  const [isRefreshing, startRefresh] = useTransition();
  const [term, setTerm] = useState(search);

  const buildUrl = ({
    status: nextStatus,
    search: nextSearch,
    sort: nextSort,
    order: nextOrder,
  }) => {
    const params = new URLSearchParams();
    if (nextStatus && nextStatus !== "ACTIVE") params.set("status", nextStatus);
    if (nextSearch) params.set("q", nextSearch);
    // Defaults stay out of the URL, the same way `pageHref` omits them.
    if (nextSort && nextSort !== DEFAULT_SORT) params.set("sort", nextSort);
    if (nextOrder && nextOrder !== DEFAULT_ORDER) {
      params.set("order", nextOrder);
    }

    const queryString = params.toString();
    return queryString ? `/teacher/classes?${queryString}` : "/teacher/classes";
  };

  /**
   * Reads the live DOM values rather than the props: a `<select>` submits the
   * form the instant it changes, and at that moment the props still describe the
   * view the teacher is leaving.
   */
  const navigateFrom = (form) => {
    const data = new FormData(form);
    router.push(
      buildUrl({
        status,
        search: String(data.get("q") ?? "").trim(),
        sort: String(data.get("sort") ?? sort),
        order: String(data.get("order") ?? order),
      }),
    );
  };

  const onSubmit = (event) => {
    event.preventDefault();
    navigateFrom(event.currentTarget);
  };

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <search className="w-full sm:max-w-xl">
        <form
          action="/teacher/classes"
          method="get"
          onSubmit={onSubmit}
          className="flex w-full flex-wrap items-center gap-2"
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
              placeholder="Search by name or code"
              aria-label="Search classes by name or code"
              className="pl-8"
            />
          </div>

          <label className="sr-only" htmlFor="classes-sort">
            Sort classes by
          </label>
          <select
            id="classes-sort"
            name="sort"
            defaultValue={sort}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className={SELECT_CLASS}
          >
            {SORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <label className="sr-only" htmlFor="classes-order">
            Order the sorted classes
          </label>
          <select
            id="classes-order"
            name="order"
            defaultValue={order}
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
            className={SELECT_CLASS}
          >
            {ORDERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
        </form>
      </search>

      <div className="flex flex-wrap items-center gap-2">
        <fieldset
          aria-label="Filter classes by status"
          className="flex items-center gap-1 rounded-topos-2 border border-border p-0.5"
        >
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() =>
                router.push(
                  buildUrl({
                    status: filter.value,
                    search: term.trim(),
                    sort,
                    order,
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
