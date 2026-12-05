import fs from "node:fs";
import path from "node:path";

import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A-1-i: `/teacher/security` and the `/teacher` shell.
 *
 * These are unit tests of the server components' access control and of the data
 * they hand to the shared security dashboard. The teacher pages are gated on
 * the TEACHER capability, so a SUPERADMIN+TEACHER account passes without any
 * role switch.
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

// The dashboard now also reads the class count through `@/actions/class-queries`,
// whose real chain terminates in a `server-only` DAL module.
vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: vi.fn(),
  fetchSecuritySnapshot: vi.fn(),
}));

vi.mock("@/actions/notification-queries", () => ({
  fetchUnreadNotificationCount: vi.fn(),
  fetchRecentNotifications: vi.fn(),
}));

vi.mock("@/actions/class-queries", () => ({
  fetchClasses: vi.fn(async () => ({
    state: "ok",
    page: { items: [], total: 0, page: 1, limit: 1, totalPages: 0 },
  })),
}));

// The dashboard's numbers now come from `GET /api/dashboard/teacher` through
// this bridge, so every `/teacher` test mocks it here rather than per-test.
vi.mock("@/actions/dashboard-queries", () => ({
  fetchTeacherDashboard: vi.fn(async () => ({
    state: "ok",
    dashboard: {
      totals: {
        classes: 0,
        students: 0,
        exercises: 0,
        exams: 0,
        draftAssessments: 0,
        pendingAppeals: 0,
        ungradedAttempts: 0,
      },
      classes: [],
      recentSubmissions: [],
      pendingAppeals: [],
    },
  })),
}));

vi.mock("@/components/dashboard/SecurityDashboardClient", () => ({
  default: (props) =>
    React.createElement("div", {
      "data-testid": "security-dashboard",
      "data-roles": (props.roles || []).join(","),
    }),
}));

vi.mock("@/components/layout/WorkspaceShell", () => ({
  default: ({ navItems, title, children }) =>
    React.createElement(
      "div",
      {
        "data-testid": "workspace-shell",
        "data-title": title,
        "data-nav": navItems
          .flatMap((group) => (group.items ?? [group]).map((item) => item.href))
          .join(","),
      },
      children,
    ),
}));

const TEACHER_USER = {
  id: "user-teacher",
  name: "Terry Teacher",
  email: "teacher@test.invalid",
  role: "TEACHER",
  roles: ["TEACHER"],
  mfaEnabled: true,
};

const OWNER_USER = {
  ...TEACHER_USER,
  id: "user-owner",
  email: "owner@test.invalid",
  role: "SUPERADMIN",
  roles: ["TEACHER", "SUPERADMIN"],
};

const PLAIN_USER = {
  ...TEACHER_USER,
  id: "user-plain",
  email: "plain@test.invalid",
  role: "USER",
  roles: ["USER"],
};

const SNAPSHOT = {
  logs: [{ id: "log-1", action: "LOGIN_SUCCESS" }],
  sessions: [{ id: "session-1", userAgent: "Firefox", isCurrent: true }],
  passkeys: [{ id: "passkey-1", name: "YubiKey" }],
  errors: { logs: null, sessions: null, passkeys: null },
};

async function loadTeacherSecurityPage() {
  const mod = await import("@/app/teacher/security/page.jsx");
  return mod.default;
}

async function loadTeacherLayout() {
  const mod = await import("@/app/teacher/layout.jsx");
  return mod;
}

beforeEach(async () => {
  vi.clearAllMocks();
  redirectMock.mockClear();
  // Notification reads are supplementary, so every test starts from a benign
  // default; only the notification tests need to say anything about them.
  const { fetchRecentNotifications, fetchUnreadNotificationCount } =
    await import("@/actions/notification-queries");
  fetchUnreadNotificationCount.mockResolvedValue({ state: "ok", count: 0 });
  fetchRecentNotifications.mockResolvedValue({
    state: "ok",
    items: [],
    total: 0,
  });
});

describe("lib/roles routing for TEACHER (A-1-i)", () => {
  it("routes a TEACHER to the teacher shell, not to /account", async () => {
    const { getPostLoginUrl, getRoleSecurityUrl } = await import(
      "@/lib/auth/roles.js"
    );

    expect(getPostLoginUrl(TEACHER_USER)).toBe("/teacher");
    expect(getRoleSecurityUrl(TEACHER_USER)).toBe("/teacher/security");
  });

  it("keeps the SUPERADMIN console for a SUPERADMIN+TEACHER account", async () => {
    const { getPostLoginUrl, getRoleSecurityUrl, hasTeacherCapability } =
      await import("@/lib/auth/roles.js");

    expect(getPostLoginUrl(OWNER_USER)).toBe("/superadmin");
    expect(getRoleSecurityUrl(OWNER_USER)).toBe("/superadmin/security");
    expect(hasTeacherCapability(OWNER_USER)).toBe(true);
  });

  it("never sends a plain USER to the teacher shell", async () => {
    const { getPostLoginUrl, getRoleSecurityUrl, hasTeacherCapability } =
      await import("@/lib/auth/roles.js");

    expect(getPostLoginUrl(PLAIN_USER)).toBe("/account");
    expect(getRoleSecurityUrl(PLAIN_USER)).toBe("/account/security");
    expect(hasTeacherCapability(PLAIN_USER)).toBe(false);
  });
});

describe("/teacher/security access control", () => {
  it("renders for an authenticated TEACHER", async () => {
    const { fetchSecuritySnapshot, fetchUser } = await import(
      "@/actions/auth-queries"
    );
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchSecuritySnapshot.mockResolvedValue(SNAPSHOT);

    const TeacherSecurityPage = await loadTeacherSecurityPage();
    const element = await TeacherSecurityPage();

    expect(redirectMock).not.toHaveBeenCalled();
    expect(element.props.user.email).toBe(TEACHER_USER.email);
    expect(element.props.errors).toEqual(SNAPSHOT.errors);
  });

  it("renders for a SUPERADMIN+TEACHER account without role switching", async () => {
    const { fetchSecuritySnapshot, fetchUser } = await import(
      "@/actions/auth-queries"
    );
    fetchUser.mockResolvedValue(OWNER_USER);
    fetchSecuritySnapshot.mockResolvedValue(SNAPSHOT);

    const TeacherSecurityPage = await loadTeacherSecurityPage();
    const element = await TeacherSecurityPage();

    expect(redirectMock).not.toHaveBeenCalled();
    expect(element.props.user.roles).toEqual(["TEACHER", "SUPERADMIN"]);
    expect(element.props.roles).toEqual(["TEACHER", "SUPERADMIN"]);
  });

  it("redirects a user without the TEACHER capability", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(PLAIN_USER);

    const TeacherSecurityPage = await loadTeacherSecurityPage();

    await expect(TeacherSecurityPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/account/security");
  });

  it("redirects unauthenticated visitors to the login page", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(null);

    const TeacherSecurityPage = await loadTeacherSecurityPage();

    await expect(TeacherSecurityPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });

  it("passes the real backend security state through unchanged", async () => {
    const { fetchSecuritySnapshot, fetchUser } = await import(
      "@/actions/auth-queries"
    );
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchSecuritySnapshot.mockResolvedValue(SNAPSHOT);

    const TeacherSecurityPage = await loadTeacherSecurityPage();
    const element = await TeacherSecurityPage();

    expect(element.props.sessions).toEqual(SNAPSHOT.sessions);
    expect(element.props.passkeys).toEqual(SNAPSHOT.passkeys);
    expect(element.props.logs).toEqual(SNAPSHOT.logs);
    expect(element.props.user.mfaEnabled).toBe(true);
  });

  it("forwards API failures instead of reporting empty state", async () => {
    const { fetchSecuritySnapshot, fetchUser } = await import(
      "@/actions/auth-queries"
    );
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchSecuritySnapshot.mockResolvedValue({
      logs: [],
      sessions: [],
      passkeys: [],
      errors: {
        logs: "Request failed with status 503",
        sessions: "Request failed with status 503",
        passkeys: "Request failed with status 503",
      },
    });

    const TeacherSecurityPage = await loadTeacherSecurityPage();
    const element = await TeacherSecurityPage();

    expect(element.props.errors.sessions).toBe(
      "Request failed with status 503",
    );
    expect(element.props.passkeys).toEqual([]);
  });
});

describe("/teacher layout", () => {
  it("renders the teacher shell for a TEACHER", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);

    const { default: TeacherLayout } = await loadTeacherLayout();
    render(await TeacherLayout({ children: React.createElement("p", null) }));

    const shell = screen.getByTestId("workspace-shell");
    expect(shell.getAttribute("data-title")).toBe("Teacher Area");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("exposes only teacher-scoped navigation", async () => {
    const { TEACHER_NAV } = await loadTeacherLayout();
    const hrefs = TEACHER_NAV.flatMap((group) =>
      group.items.map((item) => item.href),
    );

    expect(hrefs).toContain("/teacher/security");
    for (const href of hrefs) {
      expect(href.startsWith("/teacher")).toBe(true);
    }
    expect(hrefs.some((href) => href.startsWith("/admin"))).toBe(false);
    expect(hrefs.some((href) => href.startsWith("/superadmin"))).toBe(false);
  });

  it("redirects a non-teacher away from the teacher shell", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(PLAIN_USER);

    const { default: TeacherLayout } = await loadTeacherLayout();

    await expect(TeacherLayout({ children: null })).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(redirectMock).toHaveBeenCalledWith("/account/security");
  });

  it("redirects unauthenticated visitors from the teacher shell", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(null);

    const { default: TeacherLayout } = await loadTeacherLayout();

    await expect(TeacherLayout({ children: null })).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });
});

describe("/teacher dashboard", () => {
  /** A dashboard payload in the shape `mapToTeacherDashboardDTO` produces. */
  const dashboardOf = (overrides = {}) => ({
    totals: {
      classes: 1,
      students: 12,
      exercises: 0,
      exams: 0,
      draftAssessments: 0,
      pendingAppeals: 0,
      ungradedAttempts: 0,
    },
    classes: [],
    recentSubmissions: [],
    pendingAppeals: [],
    ...overrides,
  });

  const classRow = (overrides = {}) => ({
    id: "class-1",
    name: "Réseaux A",
    students: 12,
    gradedAttempts: 40,
    averagePercentage: 74.2,
    ...overrides,
  });

  /**
   * Renders the page with the dashboard read it now performs.
   *
   * The metrics come from `GET /api/dashboard/teacher` through the query bridge,
   * so every test here mocks that one read — the class list is no longer read by
   * this page at all (it has its own section below, fed by the same payload).
   */
  const renderPage = async (
    result = { state: "ok", dashboard: dashboardOf() },
  ) => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchTeacherDashboard } = await import(
      "@/actions/dashboard-queries"
    );
    const { fetchRecentNotifications, fetchUnreadNotificationCount } =
      await import("@/actions/notification-queries");

    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchTeacherDashboard.mockResolvedValue(result);
    fetchUnreadNotificationCount.mockResolvedValue({ state: "ok", count: 0 });
    fetchRecentNotifications.mockResolvedValue({
      state: "ok",
      items: [],
      total: 0,
    });

    const { default: TeacherDashboardPage } = await import(
      "@/app/teacher/page.jsx"
    );
    render(await TeacherDashboardPage());
  };

  it("does not render the account security overview, even when the data is available", async () => {
    // Security lives on `/teacher/security`, which the workspace navigation and
    // the account menu both reach. The dashboard must not mirror it: the landing
    // page is a teaching surface, and duplicating the security state here is
    // exactly what this test forbids from coming back.
    const { fetchSecuritySnapshot } = await import("@/actions/auth-queries");
    // A complete snapshot is available, so the absence below is a decision rather
    // than a side effect of a failed read.
    fetchSecuritySnapshot.mockResolvedValue(SNAPSHOT);

    await renderPage();

    // The dashboard does not read the security snapshot at all.
    expect(fetchSecuritySnapshot).not.toHaveBeenCalled();

    // None of the overview's headings, labels or measured values render.
    expect(screen.queryByText("Account security")).toBeNull();
    expect(screen.queryByText("Manage security")).toBeNull();
    expect(screen.queryByText("Two-factor authentication")).toBeNull();
    expect(screen.queryByText("Passkeys")).toBeNull();
    expect(screen.queryByText("Active sessions")).toBeNull();
    expect(screen.queryByText("Enabled")).toBeNull();
    expect(screen.queryByText("1 registered")).toBeNull();
    expect(screen.queryByText("1 device")).toBeNull();

    // The page did render: the overview proves the absences above are not the
    // vacuous result of a blank or crashed render.
    expect(screen.getByText("Your tools")).toBeDefined();
  });

  it("reads the dashboard once, through the query bridge", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchTeacherDashboard } = await import(
      "@/actions/dashboard-queries"
    );
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchTeacherDashboard.mockResolvedValue({
      state: "ok",
      dashboard: dashboardOf(),
    });

    const { default: TeacherDashboardPage } = await import(
      "@/app/teacher/page.jsx"
    );
    render(await TeacherDashboardPage());

    // One read, and it takes no argument — the endpoint has no parameters, so
    // there is nothing here that could widen the scope beyond the session.
    expect(fetchTeacherDashboard).toHaveBeenCalledTimes(1);
    expect(fetchTeacherDashboard).toHaveBeenCalledWith();
    // The old class-list read is gone: the class table now comes from the same
    // dashboard payload, so the page issues one backend call, not two.
    expect(fetchClasses).not.toHaveBeenCalled();
  });

  it("comes from Express, never from a client-side computation", async () => {
    const source = fs.readFileSync(
      path.resolve(import.meta.dirname, "../../app/teacher/page.jsx"),
      "utf8",
    );

    // No fetch in a component, and no DAL import either: the page reaches the
    // data only through the query bridge (AGENTS.md Data Security Rules).
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).toContain("@/actions/dashboard-queries");
    expect(source).not.toContain("@/data-access/");
  });

  it("points the import and add-student shortcuts at the class list", async () => {
    await renderPage();

    // An import belongs to one class, and the dashboard has none selected — so
    // the shortcut leads to the list rather than to a fabricated route.
    expect(
      screen.getByText("Import students").closest("a").getAttribute("href"),
    ).toBe("/teacher/classes");
    expect(
      screen.getByText("Add student").closest("a").getAttribute("href"),
    ).toBe("/teacher/classes");
    expect(
      screen.getByText(/Select a class before importing students/),
    ).toBeDefined();
    expect(
      screen.getByText(/Select a class before adding a student/),
    ).toBeDefined();
  });

  it("lists the classes with their size, graded count and average", async () => {
    await renderPage({
      state: "ok",
      dashboard: dashboardOf({
        classes: [
          classRow(),
          classRow({
            id: "class-2",
            name: "Systèmes B",
            students: 1,
            gradedAttempts: 0,
            averagePercentage: null,
          }),
        ],
      }),
    });

    // Each class is a real row with its own link.
    expect(
      screen.getByText("Réseaux A").closest("a").getAttribute("href"),
    ).toBe("/teacher/classes/class-1");
    expect(screen.getByText("Systèmes B")).toBeDefined();

    // BR-10.7: the average is the backend's 1-dp figure, formatted for display.
    const first = screen.getByText("Réseaux A").closest("tr");
    expect(first.textContent).toContain("74,2 %");
    expect(first.textContent).toContain("40");

    // BR-10.6: a class with nothing to average reads "—", never "0 %".
    const second = screen.getByText("Systèmes B").closest("tr");
    expect(second.textContent).toContain("—");
    expect(second.textContent).not.toContain("0 %");

    expect(screen.getByText("View all classes").closest("a")).toHaveAttribute(
      "href",
      "/teacher/classes",
    );
  });

  it("invites the first class instead of showing an empty board", async () => {
    await renderPage({
      state: "ok",
      dashboard: dashboardOf({
        totals: {
          classes: 0,
          students: 0,
          exercises: 0,
          exams: 0,
          draftAssessments: 0,
          pendingAppeals: 0,
          ungradedAttempts: 0,
        },
      }),
    });

    expect(screen.getByText("No active classes yet")).toBeDefined();
    expect(screen.getByText("Create a class").closest("a")).toHaveAttribute(
      "href",
      expect.stringContaining("/teacher/classes/new"),
    );
    // The read succeeded, so the totals are a real zero rather than a failure.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("turns a failed read into one retryable alert, never a board of zeros", async () => {
    await renderPage({
      state: "error",
      dashboard: dashboardOf({
        totals: {
          classes: 0,
          students: 0,
          exercises: 0,
          exams: 0,
          draftAssessments: 0,
          pendingAppeals: 0,
          ungradedAttempts: 0,
        },
      }),
      message: "Request failed with status 503",
    });

    expect(screen.getByRole("alert")).toBeDefined();
    expect(
      screen.getByText("Your dashboard could not be loaded"),
    ).toBeDefined();
    expect(screen.getByText("Request failed with status 503")).toBeDefined();
    // No metric is drawn for a failed read — the tiles are not rendered at all,
    // so neither a zero nor a count can be read as a fact.
    expect(screen.queryByText("Active classes")).toBeNull();
    expect(screen.queryByText("No active classes yet")).toBeNull();
    expect(screen.queryByText(/Nothing is waiting on you/)).toBeNull();
    // The tools still render: the page is usable while the numbers are not.
    expect(screen.getByText("Your tools")).toBeDefined();
    expect(screen.getByText("Try again").closest("a")).toHaveAttribute(
      "href",
      "/teacher",
    );
  });

  it("raises the queue that is waiting on the teacher", async () => {
    await renderPage({
      state: "ok",
      dashboard: dashboardOf({
        totals: {
          classes: 1,
          students: 12,
          exercises: 0,
          exams: 0,
          draftAssessments: 0,
          pendingAppeals: 4,
          ungradedAttempts: 2,
        },
      }),
    });

    // The only non-neutral tone on the page, and only because work is waiting.
    expect(screen.getByText(/4 appeals to decide/i)).toBeDefined();
    expect(screen.getByText(/2 submissions ungraded/i)).toBeDefined();
  });

  it("lists every implemented surface, each with a real destination", async () => {
    await renderPage();

    // "Classes", "Students" and "Notifications" also appear as card headings, so
    // a label is resolved to the quick-action anchor specifically: the first
    // occurrence that actually sits inside a link.
    const hrefOf = (label) =>
      screen
        .getAllByText(label)
        .map((node) => node.closest("a"))
        .find(Boolean)
        ?.getAttribute("href");

    // Teaching group
    expect(hrefOf("Create class")).toBe("/teacher/classes/new");
    expect(hrefOf("Classes")).toBe("/teacher/classes");
    expect(hrefOf("Students")).toBe("/teacher/students");
    // No global student or import route exists, so both lead to the class list.
    expect(hrefOf("Add student")).toBe("/teacher/classes");
    expect(hrefOf("Import students")).toBe("/teacher/classes");
    // Assessment group — both now exist.
    expect(hrefOf("Assessments")).toBe("/teacher/assessments");
    expect(hrefOf("Results")).toBe("/teacher/assessments");
    expect(hrefOf("Appeals")).toBe("/teacher/appeals");
    // Account group
    expect(hrefOf("Security")).toBe("/teacher/security");
    // "Notifications" also appears as a card heading; take the card's anchor.
    expect(
      screen
        .getAllByText("Notifications")
        .map((node) => node.closest("a"))
        .find(Boolean)
        ?.getAttribute("href"),
    ).toBe("/teacher/notifications");
  });

  it("advertises what exists and nothing else", async () => {
    await renderPage();

    // Assessments, results and appeals all exist end to end now (module, routes,
    // pages), so all three are advertised deliberately. What the workspace must
    // still never do is name a capability the product cannot perform, or fall
    // back to "not enabled yet" filler.
    for (const present of ["Assessments", "Results", "Appeals"]) {
      expect(screen.getAllByText(present).length).toBeGreaterThan(0);
    }

    for (const absent of ["Grading", "not enabled yet", "not available yet"]) {
      expect(screen.queryByText(new RegExp(absent, "i"))).toBeNull();
    }
  });

  describe("notifications", () => {
    const notification = (overrides = {}) => ({
      id: "notif-1",
      type: "NEW_DEVICE_DETECTED",
      title: "New sign-in",
      body: "Firefox on Windows",
      metadata: {},
      read: false,
      createdAt: "2026-11-25T10:00:00.000Z",
      ...overrides,
    });

    const notificationsOk = (items, unread = 0) => ({
      async respond() {
        const { fetchRecentNotifications, fetchUnreadNotificationCount } =
          await import("@/actions/notification-queries");
        fetchUnreadNotificationCount.mockResolvedValue({
          state: "ok",
          count: unread,
        });
        fetchRecentNotifications.mockResolvedValue({
          state: "ok",
          items,
          total: items.length,
        });
      },
    });

    const renderDashboard = async () => {
      const { fetchUser } = await import("@/actions/auth-queries");
      const { fetchTeacherDashboard } = await import(
        "@/actions/dashboard-queries"
      );
      fetchUser.mockResolvedValue(TEACHER_USER);
      fetchTeacherDashboard.mockResolvedValue({
        state: "ok",
        dashboard: {
          totals: {
            classes: 1,
            students: 12,
            exercises: 0,
            exams: 0,
            draftAssessments: 0,
            pendingAppeals: 0,
            ungradedAttempts: 0,
          },
          classes: [],
          recentSubmissions: [],
          pendingAppeals: [],
        },
      });

      const { default: TeacherDashboardPage } = await import(
        "@/app/teacher/page.jsx"
      );
      render(await TeacherDashboardPage());
    };

    it("shows the backend's unread count, never a derived one", async () => {
      await (await notificationsOk([notification()], 7)).respond();

      await renderDashboard();

      // Seven, although only one notification is rendered: the figure is the
      // backend's, not a count of the rows on screen.
      expect(screen.getByText(/7 unread/)).toBeDefined();
      // The one row is unread, announced rather than colour-coded alone.
      expect(screen.getAllByRole("listitem")[0].textContent).toContain(
        "(unread)",
      );
    });

    it("lists at most three recent notifications, with their title, body and date", async () => {
      await (
        await notificationsOk([
          notification(),
          notification({
            id: "n2",
            title: "Password changed",
            body: "",
            read: true,
          }),
          notification({
            id: "n3",
            title: "Backup codes generated",
            body: "Ten codes",
          }),
        ])
      ).respond();

      await renderDashboard();

      expect(screen.getByText("New sign-in")).toBeDefined();
      expect(screen.getByText("Firefox on Windows")).toBeDefined();
      expect(screen.getByText("Password changed")).toBeDefined();
      expect(screen.getByText("Backup codes generated")).toBeDefined();
      // The read state is announced, not colour-coded alone: rows 1 and 3 are
      // unread, row 2 is not.
      const rows = screen.getAllByRole("listitem");
      expect(rows[0].textContent).toContain("(unread)");
      expect(rows[1].textContent).not.toContain("(unread)");
      expect(rows[2].textContent).toContain("(unread)");

      const { fetchRecentNotifications } = await import(
        "@/actions/notification-queries"
      );
      expect(fetchRecentNotifications).toHaveBeenCalledWith(3);
    });

    it("links to the full notifications page", async () => {
      await renderDashboard();

      expect(
        screen
          .getByText("View all notifications")
          .closest("a")
          .getAttribute("href"),
      ).toBe("/teacher/notifications");
    });

    it("shows a genuine empty state when there are none", async () => {
      await renderDashboard();

      expect(screen.getByText("No notifications yet")).toBeDefined();
      expect(screen.queryByText(/could not be loaded\."/)).toBeNull();
    });

    it("keeps the board working when the unread count fails", async () => {
      const { fetchUnreadNotificationCount, fetchRecentNotifications } =
        await import("@/actions/notification-queries");
      fetchUnreadNotificationCount.mockResolvedValue({
        state: "error",
        count: null,
      });
      fetchRecentNotifications.mockResolvedValue({
        state: "ok",
        items: [notification()],
        total: 1,
      });

      await renderDashboard();

      // The failure is stated, not drawn as a zero.
      expect(
        screen.getByText("The unread count could not be loaded."),
      ).toBeDefined();
      // The classes board and the list are untouched.
      expect(screen.getByText("Your tools")).toBeDefined();
      expect(screen.getByText("New sign-in")).toBeDefined();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("keeps the board working when the recent list fails", async () => {
      const { fetchUnreadNotificationCount, fetchRecentNotifications } =
        await import("@/actions/notification-queries");
      fetchUnreadNotificationCount.mockResolvedValue({ state: "ok", count: 2 });
      fetchRecentNotifications.mockResolvedValue({
        state: "error",
        items: [],
        total: 0,
      });

      await renderDashboard();

      expect(
        screen.getByText("Recent notifications could not be loaded."),
      ).toBeDefined();
      // An error is never rendered as "you have none".
      expect(screen.queryByText("No notifications yet")).toBeNull();
      // The count and the classes board still render.
      expect(screen.getByText(/2 unread/)).toBeDefined();
      expect(screen.getByText("Your tools")).toBeDefined();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("reads notifications server-side, never through a client fetch", async () => {
      const source = fs.readFileSync(
        path.resolve(import.meta.dirname, "../../app/teacher/page.jsx"),
        "utf8",
      );

      expect(source).not.toMatch(/\bfetch\s*\(/);
      // The page goes through the query bridge, which goes through the DAL.
      expect(source).toContain("@/actions/notification-queries");
    });
  });
});
