import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchClasses } from "@/actions/class-queries";
import { formatDate } from "@/components/classes/format";
import { AlertPanel } from "@/components/ui/alert-panel";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/components/ui/pagination";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { StatusPill } from "@/components/ui/status-pill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { ClassesToolbar } from "./ClassesToolbar";

export const metadata = { title: "Classes" };

const PAGE_LIMIT = 20;
const STATUS_FILTERS = new Set(["ACTIVE", "ARCHIVED", "ALL"]);

// Mirrors the backend's own enums (`class.schemas.js`: CLASS_SORT_FIELDS,
// CLASS_ORDERS). Sort and order were already supported end to end — the page was
// the only layer that never passed them on.
const SORT_FIELDS = new Set(["name", "createdAt", "students"]);
const ORDERS = new Set(["asc", "desc"]);
const DEFAULT_SORT = "createdAt";
const DEFAULT_ORDER = "desc";

/**
 * Normalizes the `status` search param.
 *
 * The backend validates this again; the page only needs a value it can pass on
 * safely, and `ACTIVE` is the documented default.
 */
function normalizeStatus(value) {
  return typeof value === "string" && STATUS_FILTERS.has(value)
    ? value
    : "ACTIVE";
}

/** Same contract as `normalizeStatus`: an unknown sort is the documented default. */
function normalizeSort(value) {
  return typeof value === "string" && SORT_FIELDS.has(value)
    ? value
    : DEFAULT_SORT;
}

function normalizeOrder(value) {
  return typeof value === "string" && ORDERS.has(value) ? value : DEFAULT_ORDER;
}

/**
 * @returns {string} href for the same view with pagination applied. Sort and
 * order ride along, so paging never silently resets the ordering.
 */
function pageHref({ status, search, sort, order, page }) {
  const params = new URLSearchParams();
  if (status !== "ACTIVE") params.set("status", status);
  if (search) params.set("q", search);
  // Defaults stay out of the URL, so a plain view keeps a plain address.
  if (sort && sort !== DEFAULT_SORT) params.set("sort", sort);
  if (order && order !== DEFAULT_ORDER) params.set("order", order);
  if (page > 1) params.set("page", String(page));

  const queryString = params.toString();
  return queryString ? `/teacher/classes?${queryString}` : "/teacher/classes";
}

function StatusBadge({ status }) {
  const archived = status === "ARCHIVED";

  // Tone carries meaning, never decoration: an active class is the healthy
  // state, an archived one is inert but not a fault. `StatusPill` supplies the
  // label styling, so the row no longer hand-rolls a second pill shape.
  return (
    <StatusPill tone={archived ? "neutral" : "success"} size="sm">
      {archived ? "Archived" : "Active"}
    </StatusPill>
  );
}

/**
 * Copy for an empty list, chosen from the same two facts the view already holds.
 *
 * It returns data instead of markup so the shared `EmptyState` primitive owns the
 * surface. Every branch is preserved verbatim from the previous local component,
 * including the `ALL` branch — it re-states the default title and changes nothing,
 * which is worth removing as a separate cleanup rather than inside a visual swap,
 * where it would be invisible in the diff.
 *
 * @returns {{title: string, description: string}}
 */
function emptyStateCopy({ status, search }) {
  let title = "No classes yet";
  let description =
    "Create your first class to start organising a group, then add students from its roster.";

  if (search) {
    title = "No class matches that search";
    description = `Nothing matched “${search}”. Try a different name or code.`;
  } else if (status === "ARCHIVED") {
    title = "No archived classes";
    description =
      "Classes you archive stay readable here — history is never deleted.";
  } else if (status === "ALL") {
    title = "No classes yet";
  }

  return { title, description };
}

/**
 * `/teacher/classes` — the teacher's own classes (BR-1.1).
 *
 * Every row comes from `GET /api/classes`; nothing is hardcoded and no sample
 * data is rendered. The three failure modes are distinguished on purpose: an
 * expired session redirects, a transport failure shows a retryable error, and a
 * genuinely empty result shows the empty state. A failed request is never
 * rendered as "you have no classes".
 */
export default async function TeacherClassesPage({ searchParams }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const params = (await searchParams) ?? {};
  const status = normalizeStatus(params.status);
  const search = typeof params.q === "string" ? params.q.trim() : "";
  const sort = normalizeSort(params.sort);
  const order = normalizeOrder(params.order);

  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10);
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const result = await fetchClasses({
    page,
    limit: PAGE_LIMIT,
    status,
    search: search || undefined,
    sort,
    order,
  });

  if (result.state === "unauthenticated") redirect("/auth/login");

  const { items, total, totalPages } = result.page;

  // The empty view's copy and its escape hatch are both derived from the filters
  // the URL already carries — nothing is fetched or invented for them.
  const emptyCopy = emptyStateCopy({ status, search });
  const showClearFilters = Boolean(search) || status !== "ACTIVE";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Teacher Area"
        title="Classes"
        description="The groups assigned to you. Archiving keeps a class and its history readable — a class is never deleted."
        actions={
          <Button asChild>
            <Link href="/teacher/classes/new">New class</Link>
          </Button>
        }
      />

      <ClassesToolbar
        status={status}
        search={search}
        sort={sort}
        order={order}
      />

      {/* The backend already reports the size of the filtered set; this only
          surfaces it. On a failed read the total is not trustworthy, so the tile
          is handed `null` and renders its "not available" form rather than a
          zero — the same reason a failure is never drawn as an empty list. */}
      <StatGrid columns={1} className="max-w-xs">
        <StatTile
          label="Classes"
          value={result.state === "error" ? null : total}
          hint="Matching the current filters"
        />
      </StatGrid>

      {result.state === "error" ? (
        <AlertPanel
          title="Classes could not be loaded"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref({ status, search, sort, order, page })}>
                Try again
              </Link>
            </Button>
          }
        >
          {result.message || "The request to the server failed."}
        </AlertPanel>
      ) : items.length === 0 ? (
        <EmptyState
          title={emptyCopy.title}
          description={emptyCopy.description}
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <Button asChild>
                <Link href="/teacher/classes/new">Create a class</Link>
              </Button>
              {showClearFilters ? (
                <Button asChild variant="ghost">
                  <Link href="/teacher/classes">Clear filters</Link>
                </Button>
              ) : null}
            </div>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
          {/* The shared `Table` owns its own horizontal scroller, so a wide
              roster scrolls inside the panel instead of scrolling the page. */}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Class</TableHead>
                <TableHead>Status</TableHead>
                <TableHead numeric>Students</TableHead>
                <TableHead numeric>Assessments</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="whitespace-normal">
                    <Link
                      href={`/teacher/classes/${record.id}`}
                      className="font-medium text-topos-ink hover:underline"
                    >
                      {record.name}
                    </Link>
                    {record.code ? (
                      <span className="ml-2 font-mono text-[11px] text-topos-ink-subtle">
                        {record.code}
                      </span>
                    ) : null}
                    {/* The description is already in the DTO; it used to be
                        dropped on the way to the UI. `truncate` keeps a long
                        one to a single line rather than stretching the row. */}
                    {record.description ? (
                      <p className="mt-0.5 max-w-[42ch] truncate text-xs text-topos-ink-subtle">
                        {record.description}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={record.status} />
                  </TableCell>
                  <TableCell numeric>{record.studentCount}</TableCell>
                  <TableCell numeric>{record.assessmentCount}</TableCell>
                  <TableCell className="text-topos-ink-muted">
                    {formatDate(record.createdAt)}
                    {/* An archived row carries a second, labelled date. The
                        column header stays "Created" because that is still the
                        cell's primary value; the extra line names itself. */}
                    {record.archivedAt ? (
                      <span className="block text-xs text-topos-ink-subtle">
                        Archived {formatDate(record.archivedAt)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`/teacher/classes/${record.id}`}>View</Link>
                    </Button>
                    {record.status === "ACTIVE" ? (
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/teacher/classes/${record.id}/edit`}>
                          Edit
                        </Link>
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {totalPages > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-topos-line px-4 py-3 text-xs text-topos-ink-subtle">
              {/* The count is the tile's job now, so the footer keeps only the
                  pagination position. With one page there is nothing to say and
                  the bar is not rendered at all. */}
              <p className="tabular-nums">
                Page {page} of {totalPages}
              </p>

              <Pagination className="mx-0 w-auto justify-end">
                <PaginationContent>
                  {page > 1 ? (
                    <PaginationItem>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={pageHref({
                            status,
                            search,
                            sort,
                            order,
                            page: page - 1,
                          })}
                          rel="prev"
                        >
                          <ChevronLeft data-icon="inline-start" />
                          Previous
                        </Link>
                      </Button>
                    </PaginationItem>
                  ) : null}
                  {page < totalPages ? (
                    <PaginationItem>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={pageHref({
                            status,
                            search,
                            sort,
                            order,
                            page: page + 1,
                          })}
                          rel="next"
                        >
                          Next
                          <ChevronRight data-icon="inline-end" />
                        </Link>
                      </Button>
                    </PaginationItem>
                  ) : null}
                </PaginationContent>
              </Pagination>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
