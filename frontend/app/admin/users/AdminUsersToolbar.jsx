"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Search box for the account list.
 *
 * This is a navigation, not a mutation, so it uses a plain `GET` form like
 * `ClassesToolbar`: the filter still works while JavaScript is loading, and the
 * `router.push` path is only an enhancement.
 *
 * There is no role or status filter because `GET /api/admin/users` accepts
 * `page`, `limit` and `search` only. Filtering one page in the browser would
 * contradict the total the backend reports, so no filter is offered.
 */
export function AdminUsersToolbar({ search = "" }) {
  const router = useRouter();
  const [term, setTerm] = useState(search);

  const onSubmit = (event) => {
    event.preventDefault();

    const trimmed = term.trim();
    const params = new URLSearchParams();
    if (trimmed) params.set("q", trimmed);

    const queryString = params.toString();
    router.push(queryString ? `/admin/users?${queryString}` : "/admin/users");
  };

  return (
    <search className="w-full sm:max-w-md">
      <form
        action="/admin/users"
        method="get"
        onSubmit={onSubmit}
        className="flex w-full items-center gap-2"
      >
        <div className="relative flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            name="q"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search by name or email"
            aria-label="Search accounts by name or email"
            className="pl-8"
          />
        </div>
        <Button type="submit" variant="outline" size="sm">
          Search
        </Button>
      </form>
    </search>
  );
}
