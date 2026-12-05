import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher/assessments/[assessmentId]/submissions` — the results review.
 *
 * Two defects found while auditing this page for the slice-3 redesign, both
 * display-level and both in a grading product where the distinction matters:
 *
 *   1. `status` was rendered straight into a `StatusPill`, so a teacher read
 *      `IN_PROGRESS` / `GRADED` / `VOID` — machine enums.
 *   2. `score` was tested with a **falsy** check (`item.score ? … : "—"`), so a
 *      student who genuinely scored **0** was shown as "no score". A real zero
 *      and an absent score are different facts (the same distinction
 *      `data-access/dashboard/dto.js` calls out for BR-10.6), and the version
 *      summary used the same falsy test, so it under-counted unpublished
 *      results.
 *
 * These are behavioural assertions on rendered text, not markup, so the page can
 * keep being re-skinned without rewriting them.
 */

vi.mock("next/navigation", () => ({
  notFound: () => {
    const error = new Error("NEXT_NOT_FOUND");
    error.digest = "NEXT_NOT_FOUND";
    throw error;
  },
  redirect: (url) => {
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
}));

vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/actions/results-queries", () => ({
  fetchSubmissions: vi.fn(),
}));

// `PublishResultsForm` is a client component that reaches for the action and the
// toast surface; neither is under test here.
vi.mock("@/actions/results", () => ({
  publishResults: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

/** One row in the shape `mapToSubmissionRowDTO` produces. */
const submissionRow = (overrides = {}) => ({
  attemptId: "attempt-1",
  student: { id: "profile-1", firstName: "Yassine", lastName: "Ayadi" },
  status: "GRADED",
  submittedAt: "2026-11-25T10:00:00.000Z",
  versionId: "version-1",
  versionNumber: 1,
  score: 11,
  maxScore: 20,
  percentage: 55,
  publishedAt: null,
  resultRevision: 1,
  published: false,
  ...overrides,
});

const okResult = (items) => ({
  state: "ok",
  page: { items, total: items.length, page: 1, limit: 100, totalPages: 1 },
});

async function renderSubmissions(result) {
  const { fetchSubmissions } = await import("@/actions/results-queries");
  fetchSubmissions.mockResolvedValue(result);

  const { default: SubmissionsPage } = await import(
    "@/app/teacher/assessments/[assessmentId]/submissions/page.jsx"
  );

  render(
    await SubmissionsPage({
      params: Promise.resolve({ assessmentId: "assessment-1" }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("submissions — a score of zero is a score", () => {
  it("renders a genuine zero as 0 / maxScore rather than an em dash", async () => {
    await renderSubmissions(
      okResult([submissionRow({ score: 0, percentage: 0 })]),
    );

    expect(screen.getByText("0 / 20")).toBeDefined();
    // The absent-score marker must not be standing in for a real zero.
    expect(screen.queryByText("—")).toBeNull();
  });

  it("still renders an em dash when nothing was graded", async () => {
    await renderSubmissions(
      okResult([submissionRow({ status: "IN_PROGRESS", score: null })]),
    );

    expect(screen.getByText("—")).toBeDefined();
    expect(screen.queryByText(/^0 \//)).toBeNull();
  });

  it("counts a zero-scored unpublished result as not yet published", async () => {
    await renderSubmissions(
      okResult([
        submissionRow({ score: 0, published: false }),
        submissionRow({ attemptId: "attempt-2", score: 0, published: false }),
      ]),
    );

    // Both rows carry a real score that no student can see yet. The summary is
    // read from the version card, which is the only place that says so.
    expect(screen.getByText(/2 not yet published/)).toBeDefined();
  });
});

describe("submissions — machine enums never reach the teacher", () => {
  it("renders readable status labels instead of raw enums", async () => {
    await renderSubmissions(
      okResult([
        submissionRow({ attemptId: "a1", status: "GRADED" }),
        submissionRow({ attemptId: "a2", status: "IN_PROGRESS", score: null }),
        submissionRow({ attemptId: "a3", status: "VOID", score: null }),
      ]),
    );

    expect(screen.getByText("Graded")).toBeDefined();
    expect(screen.getByText("In progress")).toBeDefined();
    expect(screen.getByText("Void")).toBeDefined();

    for (const raw of ["GRADED", "IN_PROGRESS", "VOID"]) {
      expect(screen.queryByText(raw)).toBeNull();
    }
  });
});
