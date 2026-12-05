import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchAssessments } from "@/actions/assessment-queries";
import { fetchUser } from "@/actions/auth-queries";
import { formatDate, formatDateTime } from "@/components/classes/format";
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
import { AssessmentActions } from "./AssessmentActions";
import { AssessmentsToolbar } from "./AssessmentsToolbar";

export const metadata = { title: "Assessments" };

const PAGE_LIMIT = 20;

const STATUS_FILTERS = new Set(["DRAFT", "PUBLISHED", "ARCHIVED", "ALL"]);
const TYPE_FILTERS = new Set(["EXERCISE", "EXAM"]);

const TYPE_LABELS = { EXERCISE: "Exercise", EXAM: "Exam" };

/** Tone expresses meaning: only a live assessment is healthy. */
const STATUS_TONES = {
  DRAFT: "neutral",
  PUBLISHED: "success",
  ARCHIVED: "neutral",
};

const STATUS_LABELS = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

function normalizeStatus(value) {
  return typeof value === "string" && STATUS_FILTERS.has(value) ? value : "ALL";
}

function normalizeType(value) {
  return typeof value === "string" && TYPE_FILTERS.has(value) ? value : "";
}

/** @returns {string} href for the same view with pagination applied. */
function pageHref({ status, type, search, page }) {
  const params = new URLSearchParams();
  if (status !== "ALL") params.set("status", status);
  if (type) params.set("type", type);
  if (search) params.set("q", search);
  if (page > 1) params.set("page", String(page));

  const queryString = params.toString();
  return queryString
    ? `/teacher/assessments?${queryString}`
    : "/teacher/assessments";
}

function emptyStateCopy({ status, type, search }) {
  if (search) {
    return {
      title: "No assessment matches that search",
      description: `Nothing matched “${search}”. Try a different title.`,
    };
  }

  if (status !== "ALL" || type) {
    return {
      title: "No assessment matches these filters",
      description: "Clear the filters to see everything you have written.",
    };
  }

  return {
    title: "No assessments yet",
    description:
      "An exercise or an exam starts as a draft. Create one, then publish it to your classes.",
  };
}

/**
 * `/teacher/assessments` — the teacher's own exercises and exams.
 *
 * Lists the record and its lifecycle, not its content: questions, attempts and
 * grading are separate surfaces. A published assessment cannot be edited here,
 * because its version is frozen — that is a backend rule, and the UI simply
 * stops offering the control.
 *
 * The three failure modes are kept apart: an expired session redirects, a
 * transport failure shows a retryable error, and a genuinely empty result shows
 * the empty state.
 */
export default async function TeacherAssessmentsPage({ searchParams }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const params = (await searchParams) ?? {};
  const status = normalizeStatus(params.status);
  const type = normalizeType(params.type);
  const search = typeof params.q === "string" ? params.q.trim() : "";

  const requestedPage = Number.parseInt(String(params.page ?? "1"), 10);
  const page =
    Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  const result = await fetchAssessments({
    page,
    limit: PAGE_LIMIT,
    status,
    ...(type ? { type } : {}),
    ...(search ? { search } : {}),
  });

  if (result.state === "unauthenticated") redirect("/auth/login");

  const { items, total, totalPages } = result.page;
  const emptyCopy = emptyStateCopy({ status, type, search });
  const showClearFilters = Boolean(search) || status !== "ALL" || Boolean(type);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Teacher Area"
        title="Assessments"
        description="Exercises and exams you have written, and where each one stands. A draft becomes visible to a class only when you publish it."
        actions={
          <Button asChild>
            <Link href="/teacher/assessments/new">New assessment</Link>
          </Button>
        }
      />

      <AssessmentsToolbar status={status} type={type} search={search} />

      {result.state === "error" ? (
        <AlertPanel
          title="Assessments could not be loaded"
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref({ status, type, search, page })}>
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
                <Link href="/teacher/assessments/new">
                  Create an assessment
                </Link>
              </Button>
              {showClearFilters ? (
                <Button asChild variant="ghost">
                  <Link href="/teacher/assessments">Clear filters</Link>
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
                <TableHead>Title</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Classes</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((record) => (
                <TableRow key={record.id} className="align-top">
                  <TableCell className="whitespace-normal">
                    <Link
                      href={`/teacher/assessments/${record.id}`}
                      className="font-medium text-topos-ink hover:underline"
                    >
                      {record.title || "Untitled"}
                    </Link>
                    {record.description ? (
                      <p className="mt-0.5 max-w-[42ch] truncate text-xs text-topos-ink-subtle">
                        {record.description}
                      </p>
                    ) : null}
                    {record.versionNumber ? (
                      <p className="mt-0.5 text-xs text-topos-ink-subtle">
                        Version {record.versionNumber}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="text-topos-ink-muted">
                    {TYPE_LABELS[record.type] ?? "—"}
                  </TableCell>
                  <TableCell>
                    <StatusPill
                      tone={STATUS_TONES[record.status] ?? "neutral"}
                      size="sm"
                    >
                      {STATUS_LABELS[record.status] ?? "—"}
                    </StatusPill>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    {record.classes.length === 0 ? (
                      <span className="text-topos-ink-subtle">
                        Not assigned
                      </span>
                    ) : (
                      <ul className="flex flex-wrap gap-1.5">
                        {record.classes.map((entry) => (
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
                          </li>
                        ))}
                      </ul>
                    )}
                  </TableCell>
                  <TableCell className="text-topos-ink-muted">
                    {formatDate(record.updatedAt)}
                    {record.publishedAt ? (
                      <span className="block text-xs text-topos-ink-subtle">
                        Published {formatDateTime(record.publishedAt)}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <AssessmentActions
                      assessmentId={record.id}
                      status={record.status}
                    />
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
                          href={pageHref({
                            status,
                            type,
                            search,
                            page: page - 1,
                          })}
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
                          href={pageHref({
                            status,
                            type,
                            search,
                            page: page + 1,
                          })}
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
          {total} assessment{total === 1 ? "" : "s"}
        </p>
      ) : null}
    </div>
  );
}
