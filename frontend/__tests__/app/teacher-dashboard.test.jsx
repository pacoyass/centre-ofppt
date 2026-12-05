import { render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher` — the teacher dashboard.
 *
 * Behavioural tests, not markup tests: every assertion is written against text
 * and ARIA roles, so the page can be re-skinned without rewriting them. What they
 * pin is what a redesign must keep:
 *
 *   - a failed read is never rendered as "you have nothing";
 *   - an empty dashboard is an invitation, not a wall of zeroes;
 *   - a class with no published result reads "—", never "0 %" (BR-10.6);
 *   - an unpublished submission is labelled as such, so a score on this page is
 *     never mistaken for something the student can already see;
 *   - the guards still redirect.
 */

const { redirectMock } = vi.hoisted(() => ({ redirectMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: (url) => {
    redirectMock(url);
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

vi.mock("@/actions/auth-queries", () => ({ fetchUser: vi.fn() }));
vi.mock("@/actions/dashboard-queries", () => ({
  fetchTeacherDashboard: vi.fn(),
}));
vi.mock("@/actions/notification-queries", () => ({
  fetchRecentNotifications: vi.fn(),
  fetchUnreadNotificationCount: vi.fn(),
}));

const TEACHER_USER = {
  id: "user-teacher",
  name: "Terry Teacher",
  email: "teacher@test.invalid",
  role: "TEACHER",
  roles: ["TEACHER"],
  mfaEnabled: false,
};

const PLAIN_USER = {
  ...TEACHER_USER,
  id: "user-plain",
  role: "USER",
  roles: ["USER"],
};

/** A dashboard in the shape `mapToTeacherDashboardDTO` produces. */
const dashboard = (overrides = {}) => ({
  totals: {
    classes: 2,
    students: 3,
    exercises: 22,
    exams: 6,
    draftAssessments: 3,
    pendingAppeals: 4,
    ungradedAttempts: 0,
  },
  classes: [],
  recentSubmissions: [],
  pendingAppeals: [],
  ...overrides,
});

const EMPTY = dashboard({
  totals: {
    classes: 0,
    students: 0,
    exercises: 0,
    exams: 0,
    draftAssessments: 0,
    pendingAppeals: 0,
    ungradedAttempts: 0,
  },
});

/**
 * A stat tile, found inside the stat grid so a label that also appears as a
 * quick-action title ("Students") cannot satisfy the assertion by accident.
 */
const statTile = (label) =>
  within(document.querySelector('[data-slot="stat-grid"]'))
    .getByText(label)
    .closest('[data-slot="stat-tile"]');

async function renderDashboard(result = { state: "ok", dashboard: EMPTY }) {
  const { fetchTeacherDashboard } = await import("@/actions/dashboard-queries");
  const { fetchRecentNotifications, fetchUnreadNotificationCount } =
    await import("@/actions/notification-queries");

  fetchTeacherDashboard.mockResolvedValue(result);
  fetchUnreadNotificationCount.mockResolvedValue({ state: "ok", count: 2 });
  fetchRecentNotifications.mockResolvedValue({ state: "ok", items: [] });

  const { default: TeacherDashboardPage } = await import(
    "@/app/teacher/page.jsx"
  );

  render(await TeacherDashboardPage());
}

beforeEach(async () => {
  vi.clearAllMocks();
  const { fetchUser } = await import("@/actions/auth-queries");
  fetchUser.mockResolvedValue(TEACHER_USER);
});

describe("/teacher — access control", () => {
  it("redirects an unauthenticated visitor to the login page", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(null);

    await expect(
      (async () => {
        const { default: Page } = await import("@/app/teacher/page.jsx");
        return Page();
      })(),
    ).rejects.toThrow(/NEXT_REDIRECT/);

    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });

  it("redirects an account without the TEACHER capability", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchTeacherDashboard } = await import(
      "@/actions/dashboard-queries"
    );
    fetchUser.mockResolvedValue(PLAIN_USER);

    await expect(
      (async () => {
        const { default: Page } = await import("@/app/teacher/page.jsx");
        return Page();
      })(),
    ).rejects.toThrow(/NEXT_REDIRECT/);

    // The gate fires before any metric is read.
    expect(fetchTeacherDashboard).not.toHaveBeenCalled();
  });
});

describe("/teacher — states", () => {
  it("greets the teacher and shows the totals", async () => {
    await renderDashboard({ state: "ok", dashboard: dashboard() });

    expect(
      screen.getByRole("heading", { name: /Welcome, Terry\./ }),
    ).toBeInTheDocument();
    expect(statTile("Active classes")).toHaveTextContent("2");
    expect(statTile("Students")).toHaveTextContent("3");
    expect(statTile("Live assessments")).toHaveTextContent("28");
  });

  it("surfaces the work waiting on the teacher", async () => {
    await renderDashboard({ state: "ok", dashboard: dashboard() });

    expect(screen.getByText(/4 appeals to decide/i)).toBeInTheDocument();
  });

  it("says so plainly when nothing is waiting", async () => {
    await renderDashboard({ state: "ok", dashboard: EMPTY });

    expect(
      screen.getByText(/Nothing is waiting on you right now\./i),
    ).toBeInTheDocument();
  });

  it("renders a failed read as an alert, never as zeroes", async () => {
    await renderDashboard({
      state: "error",
      dashboard: EMPTY,
      message: "The backend API could not be reached.",
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Your dashboard could not be loaded/i,
    );
    expect(
      screen.getByText(/The backend API could not be reached\./i),
    ).toBeInTheDocument();
    // A failure must not also claim there is nothing to do.
    expect(
      screen.queryByText(/Nothing is waiting on you right now\./i),
    ).not.toBeInTheDocument();
  });

  it("invites a teacher with no classes instead of showing an empty table", async () => {
    await renderDashboard({ state: "ok", dashboard: EMPTY });

    expect(screen.getByText(/No active classes yet/i)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Create a class/i }),
    ).toBeInTheDocument();
  });
});

describe("/teacher — class averages (BR-10.6)", () => {
  it("reads an em dash for a class with no published result", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        classes: [
          {
            id: "class-2",
            name: "SIO 1B",
            students: 1,
            gradedAttempts: 0,
            averagePercentage: null,
          },
        ],
      }),
    });

    const row = screen.getByRole("link", { name: "SIO 1B" }).closest("tr");
    expect(row).toHaveTextContent("—");
    expect(row).not.toHaveTextContent("0 %");
  });

  it("shows a real average to one decimal place", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        classes: [
          {
            id: "class-1",
            name: "SIO 1A",
            students: 32,
            gradedAttempts: 40,
            averagePercentage: 74.2,
          },
        ],
      }),
    });

    const row = screen.getByRole("link", { name: "SIO 1A" }).closest("tr");
    expect(row).toHaveTextContent("74,2 %");
  });
});

describe("/teacher — unpublished results", () => {
  it("labels a submission whose result is not published", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        recentSubmissions: [
          {
            attemptId: "attempt-1",
            studentName: "Youssef El Amrani",
            assessmentTitle: "Examen Réseaux",
            submittedAt: "2026-12-03T09:00:00.000Z",
            score: "31.50",
            maxScore: "40.00",
            percentage: 78.75,
            published: false,
          },
        ],
      }),
    });

    expect(screen.getByText("Not published")).toBeInTheDocument();
    expect(screen.queryByText("Published")).not.toBeInTheDocument();
    expect(screen.getByText("Youssef El Amrani")).toBeInTheDocument();
  });

  it("labels a published submission as published", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        recentSubmissions: [
          {
            attemptId: "attempt-1",
            studentName: "Youssef El Amrani",
            assessmentTitle: "Examen Réseaux",
            submittedAt: "2026-12-03T09:00:00.000Z",
            score: "31.50",
            maxScore: "40.00",
            percentage: 78.75,
            published: true,
          },
        ],
      }),
    });

    expect(screen.getByText("Published")).toBeInTheDocument();
    expect(screen.queryByText("Not published")).not.toBeInTheDocument();
  });

  it("shows no score at all for a submission that has none", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        recentSubmissions: [
          {
            attemptId: "attempt-2",
            studentName: "Salma Benali",
            assessmentTitle: "Exercice VLAN",
            submittedAt: "2026-12-03T09:30:00.000Z",
            score: null,
            maxScore: null,
            percentage: null,
            published: false,
          },
        ],
      }),
    });

    expect(screen.getByText("Salma Benali")).toBeInTheDocument();
    // A dash, never a fabricated "0.00 / —".
    expect(screen.queryByText(/0\.00/)).not.toBeInTheDocument();
  });

  it("lists the pending appeals with a link to each", async () => {
    await renderDashboard({
      state: "ok",
      dashboard: dashboard({
        pendingAppeals: [
          {
            appealId: "appeal-1",
            studentName: "Amine El Idrissi",
            assessmentTitle: "Examen Réseaux",
            scope: "QUESTION",
            createdAt: "2026-12-02T08:00:00.000Z",
          },
        ],
      }),
    });

    expect(
      screen.getByRole("link", { name: "Amine El Idrissi" }),
    ).toHaveAttribute("href", "/teacher/appeals/appeal-1");
    expect(screen.getByText("One question")).toBeInTheDocument();
  });
});
