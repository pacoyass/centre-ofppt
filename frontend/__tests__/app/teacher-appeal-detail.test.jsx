import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher/appeals/[appealId]` — one appeal, for the owning teacher.
 *
 * A real defect found while auditing this page for the slice-4 redesign:
 * `<AppealMessageForm>` was rendered for an **open** appeal with **no import**,
 * so the identifier was undefined and React threw on render. The open state
 * (`SUBMITTED` / `UNDER_REVIEW`) is precisely the state a teacher opens this page
 * for, so the page was broken for its main use case while every closed-appeal
 * path rendered fine.
 *
 * The build could not catch it: an undefined JSX component fails at render, not
 * at compile time, and no test rendered this page. These assertions render it.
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

vi.mock("@/actions/appeal-queries", () => ({
  fetchAppeal: vi.fn(),
  fetchAppeals: vi.fn(),
}));

vi.mock("@/actions/results-queries", () => ({
  fetchSubmission: vi.fn(),
}));

// Both client forms on this page reach for these actions; neither is under test.
vi.mock("@/actions/appeals", () => ({
  decideAppeal: vi.fn(),
  addAppealMessage: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

/** An appeal in the shape the page reads, defaulting to an OPEN one. */
const appealFixture = (overrides = {}) => ({
  appealId: "appeal-12345678",
  attemptId: "attempt-1",
  status: "SUBMITTED",
  scope: "QUESTION",
  createdAt: "2026-11-25T10:00:00.000Z",
  decidedAt: null,
  studentMessage: "I think question 2 deserved the point.",
  decisionMessage: null,
  student: { firstName: "Sara", lastName: "Bennani" },
  version: { title: "Routage statique", assessmentId: "assessment-1" },
  question: { position: 2, prompt: "Écrivez la commande." },
  actions: { canDecide: true },
  messages: [],
  ...overrides,
});

async function renderAppealDetail(appeal) {
  const { fetchAppeal } = await import("@/actions/appeal-queries");
  const { fetchSubmission } = await import("@/actions/results-queries");

  fetchAppeal.mockResolvedValue(
    appeal === null
      ? { state: "error", message: "Request failed with status 503" }
      : { state: "ok", appeal },
  );
  fetchSubmission.mockResolvedValue({ state: "ok", submission: null });

  const { default: TeacherAppealPage } = await import(
    "@/app/teacher/appeals/[appealId]/page.jsx"
  );

  return render(
    await TeacherAppealPage({ params: Promise.resolve({ appealId: "a1" }) }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("appeal detail — an open appeal renders", () => {
  it("renders the disputed appeal and the message form without throwing", async () => {
    await renderAppealDetail(appealFixture());

    expect(screen.getByText(/Sara Bennani/)).toBeDefined();
    expect(
      screen.getByText(/I think question 2 deserved the point/),
    ).toBeDefined();
  });

  it("offers the teacher's message form while the thread is open", async () => {
    await renderAppealDetail(appealFixture({ status: "UNDER_REVIEW" }));

    // The regression: this control needs `AppealMessageForm` to be imported.
    expect(screen.getByLabelText(/message/i)).toBeDefined();
  });

  it("renders the decision form while the appeal can still be decided", async () => {
    await renderAppealDetail(appealFixture());

    expect(
      screen.getByRole("button", { name: /Save decision/i }),
    ).toBeDefined();
    expect(screen.getByText("Decision")).toBeDefined();
  });
});

describe("appeal detail — a closed appeal is read-only", () => {
  it("offers no decision form once the appeal is decided", async () => {
    await renderAppealDetail(
      appealFixture({
        status: "ACCEPTED",
        decidedAt: "2026-11-26T10:00:00.000Z",
        decisionMessage: "The point stands.",
        actions: { canDecide: false },
      }),
    );

    expect(screen.queryByRole("button", { name: /Save decision/i })).toBeNull();
    expect(screen.getByText(/no further decision is possible/)).toBeDefined();
    expect(screen.getByText(/read-only/)).toBeDefined();
  });
});

describe("appeal detail — machine enums never reach the teacher", () => {
  it("renders readable status labels instead of raw enums", async () => {
    await renderAppealDetail(appealFixture({ status: "UNDER_REVIEW" }));

    expect(screen.getByText("Under review")).toBeDefined();
    expect(screen.queryByText("UNDER_REVIEW")).toBeNull();
  });
});
