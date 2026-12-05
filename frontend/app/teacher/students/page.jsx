import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchStudents } from "@/actions/student-queries";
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
import { StudentsToolbar } from "./StudentsToolbar";

export const metadata = { title: "Students" };

const PAGE_LIMIT = 20;

// Mirrors the endpoint's own enum, which in turn mirrors the class roster's.
const STATUS_FILTERS = new Set(["ACTIVE", "WITHDRAWN", "COMPLETED", "ALL"]);

// The labels are also the empty-state copy, so they live in one place.
const STATUS_LABELS = {
  ACTIVE: "active",
  WITHDRAWN: "withdrawn",
  COMPLETED: "completed",
};

// What the count under the table says. `ALL` gets its own wording rather than a
// vague "matching", because it is the only filter that spans every state.
const COUNT_SUFFIX = {
  ACTIVE: " currently enrolled",
  WITHDRAWN: " with a withdrawn enrollment",
  COMPLETED: " with a completed enrollment",
  ALL: " across all enrollment states",
};

/**
 * Normalizes the `status` search param.
 *
 * The backend validates this again; the page only needs a value it can pass on
 * safely, and `ACTIVE` is the documented default (BR-2.6: an unfiltered list
 * means current membership).
 */
function normalizeStatus(value) {
  return typeof value === "string" && STATUS_FILTERS.has(value)
    ? value
    : "ACTIVE";
}

/**
 * @returns {string} href for the same view with pagination applied. Status and
 * search ride along, so paging never silently resets the filters.
 */
function pageHref({ status, search, page }) {
  const params = new URLSearchParams();
  if (status !== "ACTIVE") params.set("status", status);
  if (search) params.set("q", search);
  if (page > 1) params.set("page", String(page));

  const queryString = params.toString();
  return queryString ? `/teacher/students?${queryString}` : "/teacher/students";
}

/**
 * Copy for an empty list, chosen from the same two facts the view already holds.
 *
 * @returns {{title: string, description: string}}
 */
function emptyStateCopy({ status, search }) {
  if (search) {
    return {
      title: "No student matches that search",
      description: `Nothing matched “${search}”. Try a different name or student number.`,
    };
  }

  if (status === "WITHDRAWN" || status === "COMPLETED") {
    const label = STATUS_LABELS[status];
    return {
      title: `No ${label} students`,
      description: `Students whose enrollment is ${label} keep their history and appear here.`,
    };
  }

  return {
    title: "No students yet",
    description:
      "Add a student from a class roster, or import a list of students into a class.",
  };
}

/**
 * One row's classes, as flat text with a pill only when a status is worth
 * flagging.
 *
 * A student can sit in several classes with different enrollment states, so
 * there is deliberately no single row-level status: an `ACTIVE` enrollment needs
 * no marking, and anything else says which class it belongs to rather than
 * implying the whole student is inactive.
 */
function ClassList({ classes }) {
  if (classes.length === 0) {
    return <span className="text-topos-ink-subtle">—</span>;
  }

  return (
    <ul className="flex flex-wrap gap-1.5">
      {classes.map((entry) => (
        <li
          key={entry.classGroupId}
          className="inline-flex items-center gap-1.5 rounded-topos-1 border border-topos-line px-2 py-0.5 text-xs"
        >
          <Link
            href={`/teacher/classes/${entry.classGroupId}`}
            className="max-w-[16ch] truncate hover:underline"
          >
            {entry.name || "Unnamed class"}
          </Link>
          {entry.code ? (
            <span className="font-mono text-[11px] text-topos-ink-subtle">
              {entry.code}
            </span>
          ) : null}
          {entry.status && entry.status !== "ACTIVE" ? (
            <StatusPill tone="neutral" size="sm">
              {entry.status === "WITHDRAWN" ? "Withdrawn" : "Completed"}
            </StatusPill>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * `/teacher/students` — every student enrolled in a class this teacher owns.
 *
 * The list is cross-class by design, so a student in several of the teacher's
 * classes is one row, not several. Nothing here decides ownership: the backend
 * derives it from the session, and a student who belongs only to another
 * teacher's class matches no row.
 *
 * The two failure modes are kept apart on purpose: an expired session redirects,
 * a transport failure shows a retryable error, and a genuinely empty result
 * shows the empty state. A failed request is never rendered as "no students".
 */
export default async function TeacherStudentsPage({ searchParams }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const params = (await searchParams) ?? {};
  const status = normalizeStatus(params.status);
  const search = typeof params.q === "string" ? params.q.trim() : "";

  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10);
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const result = await fetchStudents({
    page,
    limit: PAGE_LIMIT,
    status,
    search: search || undefined,
  });

  if (result.state === "unauthenticated") redirect("/auth/login");

  const { items, total, totalPages } = result.page;
  const emptyCopy = emptyStateCopy({ status, search });
  const showClearFilters = Boolean(search) || status !== "ACTIVE";

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Teacher Area"
        title="Students"
        description="Every student enrolled in your classes. A student who appears in more than one of your classes is listed once, with each class shown beside their name."
      />

      <StudentsToolbar status={status} search={search} />

      {result.state === "error" ? (
        <AlertPanel
          title="Students could not be loaded"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref({ status, search, page })}>Try again</Link>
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
                <Link href="/teacher/classes">Open classes</Link>
              </Button>
              {showClearFilters ? (
                <Button asChild variant="ghost">
                  <Link href="/teacher/students">Clear filters</Link>
                </Button>
              ) : null}
            </div>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-topos-3 border border-topos-line bg-topos-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Student number</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Classes</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((record) => (
                <TableRow key={record.id} className="align-top">
                  <TableCell className="font-mono text-[11px] tabular-nums">
                    {record.studentNumber || "—"}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {/* A link, not plain text. The comment that used to sit here
                        claimed there was no student details route; there is one
                        (`/teacher/students/[studentProfileId]`) and the class
                        roster already linked to it, so the index was the only
                        surface that could not reach a page it owns. */}
                    <Link
                      href={`/teacher/students/${record.id}`}
                      className="font-medium text-topos-ink hover:underline"
                    >
                      {[record.lastName, record.firstName]
                        .filter(Boolean)
                        .join(" ") || "Unnamed student"}
                    </Link>
                  </TableCell>
                  <TableCell className="text-topos-ink-muted">
                    {record.email ? (
                      <span className="break-all">{record.email}</span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <ClassList classes={record.classes} />
                  </TableCell>
                  <TableCell className="text-topos-ink-muted tabular-nums">
                    {formatDate(record.createdAt)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {totalPages > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-topos-line px-4 py-3 text-xs text-topos-ink-subtle">
              <p className="tabular-nums">
                Page {page} of {totalPages}
              </p>

              <Pagination className="mx-0 w-auto justify-end">
                <PaginationContent>
                  {page > 1 ? (
                    <PaginationItem>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={pageHref({ status, search, page: page - 1 })}
                          rel="prev"
                        >
                          Previous
                        </Link>
                      </Button>
                    </PaginationItem>
                  ) : null}
                  {page < totalPages ? (
                    <PaginationItem>
                      <Button asChild variant="outline" size="sm">
                        <Link
                          href={pageHref({ status, search, page: page + 1 })}
                          rel="next"
                        >
                          Next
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

      {result.state === "ok" && items.length > 0 ? (
        <p className="text-xs text-topos-ink-subtle tabular-nums">
          {total} student{total === 1 ? "" : "s"}
          {COUNT_SUFFIX[status] ?? ""}
        </p>
      ) : null}
    </div>
  );
}
