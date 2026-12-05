import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AcademicOverviewClient from "@/app/superadmin/academic/AcademicOverviewClient";
import AuditLogsClient from "@/app/superadmin/audit-logs/AuditLogsClient";
import BlacklistClient from "@/app/superadmin/blacklist/BlacklistClient";
import InvitationsManagerClient from "@/app/superadmin/invitations/InvitationsManagerClient";
import SuperadminDashboardClient from "@/app/superadmin/SuperadminDashboardClient";

vi.mock("next/link", () => ({
  default: ({ href, children }) => (
    <a href={typeof href === "string" ? href : "#"}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/actions/superadmin", () => ({
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
  inviteUserAction: vi.fn(),
  revokeInvitationAction: vi.fn(),
  addToBlacklistAction: vi.fn(),
  removeFromBlacklistAction: vi.fn(),
  updateUserRoleAction: vi.fn(),
  toggleUserActiveAction: vi.fn(),
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

const METRICS = {
  totalUsers: 4,
  activeUsers: 3,
  newUsersThisWeek: 1,
  mfaEnabled: 2,
  pendingInvitations: 1,
  // Matches the real contract built in `app/superadmin/page.jsx`, which emits
  // `{ role, count }` entries - not `{ name, count }`.
  roleDistribution: [
    { role: "TEACHER", count: 2 },
    { role: "ADMIN", count: 1 },
  ],
};

const USERS = [
  {
    id: "u1",
    name: "Amina",
    email: "amina@example.com",
    isActive: true,
    mfaEnabled: true,
    roleId: "r1",
    roleName: "ADMIN",
    createdAt: "2026-11-01T10:00:00.000Z",
    avatarUrl: null,
  },
];

const INVITATIONS = [
  {
    id: "i1",
    email: "youssef@example.com",
    status: "PENDING",
    expiresAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-11-01T10:00:00.000Z",
    roleName: "TEACHER",
    roleId: "r2",
    invitedByName: "Owner",
  },
];

const ROLES = [
  {
    id: "r2",
    name: "TEACHER",
    description: "Teaching staff",
    isSystem: false,
    permissions: [{ id: "p1" }],
  },
];

const ACTIVITY = [
  {
    id: "a1",
    action: "user.login",
    ipAddress: "127.0.0.1",
    userAgent: "vitest",
    details: { password: "hunter2" },
    createdAt: "2026-11-10T10:00:00.000Z",
    userName: "Owner",
    userEmail: "owner@example.com",
  },
];

const BLACKLIST = [
  {
    id: "b1",
    type: "IP",
    value: "10.0.0.1",
    reason: "Repeated failed logins",
    expiresAt: null,
    createdAt: "2026-11-01T10:00:00.000Z",
  },
];

const PAGINATION = { page: 1, pages: 1, total: 1, limit: 20 };

const expectSingleH1 = (text) => {
  const headings = screen.getAllByRole("heading", { level: 1 });
  expect(headings).toHaveLength(1);
  expect(headings[0]).toHaveTextContent(text);
};

/**
 * Turn 306. The exact envelope `getAcademicOverviewDAL` returns, mirroring the
 * real `GET /api/superadmin/academic-overview` payload.
 */
const ACADEMIC = {
  available: true,
  reason: null,
  data: {
    generatedAt: "2026-11-16T10:00:00.000Z",
    people: { students: 128, teachers: 6 },
    classes: { total: 7, active: 5, archived: 2 },
    enrollments: { total: 40, active: 33, classesWithoutStudents: 1 },
    learning: { exercises: 9, exams: 4, published: 6 },
    attempts: {
      total: 20,
      inProgress: 2,
      submitted: 3,
      graded: 14,
      expired: 1,
      submittedLast7Days: 5,
    },
  },
};

/** A failed retrieval: the DAL never collapses this into zeros. */
const ACADEMIC_UNAVAILABLE = {
  available: false,
  reason: "request_failed",
  data: null,
};

/** A response that omitted some figures - each one must read as unavailable. */
const ACADEMIC_PARTIAL = {
  available: true,
  reason: null,
  data: {
    generatedAt: "2026-11-16T10:00:00.000Z",
    people: { students: 128, teachers: null },
    classes: { total: 7, active: null, archived: 2 },
    enrollments: { total: 40, active: 33, classesWithoutStudents: null },
    learning: { exercises: 9, exams: 4, published: 6 },
    attempts: {
      total: 20,
      inProgress: 2,
      submitted: 3,
      graded: 14,
      expired: 1,
      submittedLast7Days: null,
    },
  },
};

const ALL_ZERO_ACADEMIC = {
  available: true,
  reason: null,
  data: {
    generatedAt: "2026-11-16T10:00:00.000Z",
    people: { students: 0, teachers: 0 },
    classes: { total: 0, active: 0, archived: 0 },
    enrollments: { total: 0, active: 0, classesWithoutStudents: 0 },
    learning: { exercises: 0, exams: 0, published: 0 },
    attempts: {
      total: 0,
      inProgress: 0,
      submitted: 0,
      graded: 0,
      expired: 0,
      submittedLast7Days: 0,
    },
  },
};

const renderDashboard = (overrides = {}) =>
  render(
    <SuperadminDashboardClient
      metrics={METRICS}
      recentUsers={USERS}
      recentInvitations={INVITATIONS}
      recentActivity={ACTIVITY}
      security={{ blacklistCount: 1 }}
      {...overrides}
    />,
  );

/** Turn 307: the academic page owns the aggregate, so it gets its own mount. */
const renderAcademic = (academicOverview = ACADEMIC) =>
  render(<AcademicOverviewClient academicOverview={academicOverview} />);

/**
 * A `StatTile`'s own rendered text, found through its `data-slot` frame. Scoping
 * matters here: "Classes" and "Enrollments" are also `StatLine` labels in the
 * panel below, so an unscoped lookup would match more than one node.
 */
const tileFor = (label) => {
  const tile = screen
    .getAllByText(label)
    .map((el) => el.closest("[data-slot='stat-tile']"))
    .find(Boolean);
  expect(tile, `no metric tile labelled ${label}`).toBeTruthy();
  return tile;
};

/** The educational `<section>` on the academic page, so a zero cannot hide. */
const academicSection = () =>
  screen.getByText("Academic aggregates").closest("section");

/**
 * Turn 304. `/superadmin/roles` shipped from Turn 303 with `EmptyState` handed a
 * JSX element instead of a component, which threw "Element type is invalid" and
 * took the whole route down. Turn 303's coverage for that screen was pure-function
 * and source-level only, so nothing rendered it and nothing caught it.
 *
 * These are initial-render smoke tests for the other four screens rewritten in
 * that turn. They are deliberately shallow - mount, and pin the ratified header -
 * because the defect class they exist for (a broken prop type, or a crash on the
 * empty branch) is only ever visible at render time.
 */
describe("Turn 304 - migrated superadmin screens render on first paint", () => {
  it("renders the platform overview", () => {
    renderDashboard();
    expectSingleH1("Platform Overview");
  });

  it("renders the platform overview with no data at all", () => {
    renderDashboard({
      metrics: { ...METRICS, roleDistribution: [] },
      recentUsers: [],
      recentInvitations: [],
      recentActivity: [],
      security: {},
    });
    expectSingleH1("Platform Overview");
  });

  it("reports platform facts and no academic aggregate", () => {
    renderDashboard();

    // The four account tiles come from the platform metrics.
    expect(tileFor("Total accounts").textContent).toContain("4");
    expect(tileFor("Active accounts").textContent).toContain("3");
    expect(tileFor("Teaching accounts").textContent).toContain("2");
    expect(tileFor("Pending invites").textContent).toContain("1");

    // Every academic surface belongs to `/superadmin/academic` now.
    expect(
      screen.queryByText("Academic aggregates unavailable"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("No academic activity yet"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Aggregate and read-only"),
    ).not.toBeInTheDocument();

    // No educational total may be fabricated to fill a gap. These are the
    // labels a placeholder dashboard would reach for.
    for (const invented of [
      "Students",
      "Teachers",
      "Total classes",
      "Enrolled students",
      "Learning attempts",
      "Total exercises",
      "Total exams",
      "Completion rate",
      "Platform health",
    ]) {
      expect(screen.queryByText(invented)).not.toBeInTheDocument();
    }
  });

  it("counts teaching accounts from the account distribution", () => {
    renderDashboard();

    // `roleDistribution` reports two TEACHER accounts, so the tile reads 2. It
    // is an identity fact, not the academic "Teachers" aggregate.
    expect(tileFor("Teaching accounts").textContent).toContain("2");
    expect(tileFor("Teaching accounts").textContent).toContain(
      "TEACHER role accounts",
    );
    expect(screen.queryByText("Teachers")).not.toBeInTheDocument();
  });

  it("puts needs-attention first, then state, then activity", () => {
    renderDashboard({ metrics: { ...METRICS, available: true } });

    // The approved reading order: the question "does anything need me?" is
    // answered before any figure, and activity comes last.
    const sections = [
      "Needs attention",
      "Platform state",
      "Platform activity",
    ].map((heading) => screen.getByText(heading).closest("section"));
    for (const section of sections) expect(section).not.toBeNull();

    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(
      sections[0].compareDocumentPosition(sections[1]) & FOLLOWING,
    ).toBeTruthy();
    expect(
      sections[1].compareDocumentPosition(sections[2]) & FOLLOWING,
    ).toBeTruthy();
  });

  it("labels the operations panel honestly and links it to Audit Logs", () => {
    renderDashboard();

    expect(
      screen.getByText("Recent administrative operations"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Service availability, import processing/i),
    ).toBeInTheDocument();
  });
  it("renders invitations", () => {
    render(
      <InvitationsManagerClient
        initialInvitations={INVITATIONS}
        roles={ROLES}
      />,
    );
    expectSingleH1("Invitations");
  });

  it("renders invitations when there are none", () => {
    render(<InvitationsManagerClient initialInvitations={[]} roles={ROLES} />);
    expectSingleH1("Invitations");
  });

  it("renders audit logs", () => {
    render(<AuditLogsClient logs={ACTIVITY} pagination={PAGINATION} />);
    expectSingleH1("Audit Logs");
  });

  it("renders audit logs when there are none", () => {
    render(<AuditLogsClient logs={[]} pagination={PAGINATION} />);
    expectSingleH1("Audit Logs");
  });

  it("renders the security blacklist", () => {
    render(<BlacklistClient initialEntries={BLACKLIST} />);
    expectSingleH1("Security Blacklist");
  });

  it("renders the security blacklist when it is empty", () => {
    render(<BlacklistClient initialEntries={[]} />);
    expectSingleH1("Security Blacklist");
  });
});

/**
 * Turn 307. The academic aggregate lives on its own page, `/superadmin/academic`,
 * served by the same dedicated read-only SUPERADMIN endpoint. The state that
 * matters most is the one where that endpoint cannot be reached: the page must
 * never present an unretrieved count as a real zero.
 */
describe("Turn 307 - the academic overview reports real aggregates", () => {
  it("renders the academic overview header", () => {
    renderAcademic();
    expectSingleH1("Academic Overview");
    expect(screen.getByText("Educational Platform")).toBeInTheDocument();
  });

  it("renders the headline totals from the response contract", () => {
    renderAcademic();

    // Each figure is read from the response, in the tile that names it.
    expect(tileFor("Students").textContent).toContain("128");
    expect(tileFor("Teachers").textContent).toContain("6");
    expect(tileFor("Classes").textContent).toContain("7");
    expect(tileFor("Classes").textContent).toContain("5 active");
    expect(tileFor("Enrollments").textContent).toContain("40");
    expect(tileFor("Enrollments").textContent).toContain("33 active");

    // The panels read the remaining sections of the same response.
    for (const label of [
      "Archived classes",
      "Classes without students",
      "Active enrollments",
      "Exercises",
      "Exams",
      "Published assessments",
      "Attempts in progress",
      "Submitted attempts",
      "Graded attempts",
      "Expired attempts",
      "Submitted (last 7 days)",
      "Total attempts",
    ]) {
      expect(
        screen.getByText(label),
        `${label} must render`,
      ).toBeInTheDocument();
    }
  });

  it("stamps the aggregate with its generation time", () => {
    renderAcademic();
    // The backend's `generatedAt` is rendered so a stale snapshot is visible.
    expect(screen.getByText(/^Generated /)).toBeInTheDocument();
  });

  it("reports an unavailable aggregate as unavailable, not as zeros", () => {
    renderAcademic(ACADEMIC_UNAVAILABLE);

    const section = academicSection();
    expect(section).not.toBeNull();
    expect(section.textContent).toMatch(/academic aggregates unavailable/i);
    expect(section.textContent).toMatch(/unreachable metric is not a zero/i);

    // The decisive assertion: not one digit anywhere in the educational
    // section, so no figure can have been defaulted to 0.
    expect(section.textContent).not.toMatch(/\d/);

    // And a failure is not an empty platform.
    expect(
      screen.queryByText("No academic activity yet"),
    ).not.toBeInTheDocument();
  });

  it("keeps every metric visible when every value is zero", () => {
    renderAcademic(ALL_ZERO_ACADEMIC);

    // A retrieved zero is a fact, so it is rendered as one: the band and both
    // panels stay on the page instead of being replaced by an empty state.
    for (const label of ["Students", "Teachers", "Classes", "Enrollments"]) {
      const tile = tileFor(label);
      expect(tile.textContent, `${label} must render a zero`).toContain("0");
      expect(
        tile.textContent,
        `${label} must not read as unavailable`,
      ).not.toContain("Unavailable");
    }

    expect(tileFor("Classes").textContent).toContain("0 active");
    expect(tileFor("Enrollments").textContent).toContain("0 active");

    // The detail panels survive an all-zero response too.
    for (const label of [
      "Archived classes",
      "Classes without students",
      "Active enrollments",
      "Exercises",
      "Exams",
      "Published assessments",
      "Attempts in progress",
      "Submitted attempts",
      "Graded attempts",
      "Expired attempts",
      "Submitted (last 7 days)",
      "Total attempts",
    ]) {
      expect(
        screen.getByText(label),
        `${label} must still render`,
      ).toBeInTheDocument();
    }
  });

  it("adds the empty notice below the metrics instead of replacing them", () => {
    renderAcademic(ALL_ZERO_ACADEMIC);

    const notice = screen
      .getByText("No academic activity yet")
      .closest("[data-slot='empty-state']");
    expect(notice).not.toBeNull();
    expect(notice.textContent).toContain(
      "Metrics will update as teachers create classes and learners begin using TOPOS.",
    );

    // Reading order: the metric band first, the explanation after it.
    const students = tileFor("Students");
    const FOLLOWING = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(students.compareDocumentPosition(notice) & FOLLOWING).toBeTruthy();

    // A real zero is not a failure and must not borrow the failure notice.
    expect(
      screen.queryByText("Academic aggregates unavailable"),
    ).not.toBeInTheDocument();
  });

  it("degrades a partial response one figure at a time", () => {
    renderAcademic(ACADEMIC_PARTIAL);

    // Supplied figures still render...
    expect(tileFor("Students").textContent).toContain("128");

    // ...while an omitted one reads as unavailable, never as 0.
    const teachers = tileFor("Teachers");
    expect(teachers.textContent).toContain("Unavailable");
    expect(teachers.textContent).not.toMatch(/0/);

    // A partial response is not a failure.
    expect(
      screen.queryByText("Academic aggregates unavailable"),
    ).not.toBeInTheDocument();
  });

  it("states the aggregate boundary", () => {
    renderAcademic();

    expect(screen.getByText("Aggregate and read-only")).toBeInTheDocument();
    expect(screen.getByText(/continue to authorize the/i)).toBeInTheDocument();
  });

  it("keeps the route boundaries and protection in place", () => {
    // Both overview routes are separate segments under one protected layout, so
    // the segment-level loading and error surfaces cover both.
    const root = process.cwd();
    expect(
      existsSync(path.join(root, "app", "superadmin", "loading.jsx")),
    ).toBe(true);
    expect(existsSync(path.join(root, "app", "superadmin", "error.jsx"))).toBe(
      true,
    );

    // The academic page is its own segment with its own page and its own guard.
    const pagePath = path.join(
      root,
      "app",
      "superadmin",
      "academic",
      "page.jsx",
    );
    expect(existsSync(pagePath)).toBe(true);

    const source = readFileSync(pagePath, "utf8");
    expect(source).toMatch(/requireRole\(user, \["SUPERADMIN"\]\)/);
    expect(source).toMatch(/fetchAcademicOverview\(\)/);
    expect(source).toMatch(/AcademicOverviewClient/);
  });
});

/**
 * The overview's counters come from the SUPERADMIN governance aggregate, not
 * from the paginated account list. Two properties follow, and both are pinned
 * here: every figure rendered is the figure that was counted, and a figure that
 * was not retrieved is not a zero.
 */
describe("Platform overview — counted aggregates, never a page size", () => {
  /** A 30-day window: 3 signups on one day, 1 on another, zeros elsewhere. */
  const GROWTH = {
    windowDays: 30,
    series: Array.from({ length: 30 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 9, 22 + index)).toISOString().split("T")[0],
      count: index === 22 ? 3 : index === 28 ? 1 : 0,
    })),
  };

  /** The aggregate as `/api/superadmin/platform-overview` returns it. */
  const AGGREGATE = {
    ...METRICS,
    available: true,
    // Deliberately inconsistent with `active + suspended`: reading the counted
    // values is what makes the difference visible.
    totalUsers: 11,
    historicalUsers: 12,
    activeUsers: 9,
    suspendedUsers: 5,
    lockedUsers: 1,
    unverifiedUsers: 4,
    mfaEnabled: 4,
    mfaAdoptionRate: 36,
    activeSessions: 6,
    failedLogins24h: 5,
    generatedAt: "2026-11-20T10:00:00.000Z",
  };

  /** The whole `<div>` a `StatLine` renders, so label and value read together. */
  const statLineText = (label) => {
    const nodes = screen.queryAllByText(label);
    if (nodes.length === 0) return "";
    return nodes.map((node) => node.parentElement.textContent).join(" | ");
  };

  it("renders the counted figures rather than derivations", () => {
    renderDashboard({ metrics: AGGREGATE, growth: GROWTH });

    expect(tileFor("Total accounts").textContent).toContain("11");
    expect(tileFor("Active accounts").textContent).toContain("9");
    // 11 - 9 = 2 is what the previous derivation reported; the backend counted
    // 5, and the console must show the counted figure.
    expect(tileFor("Suspended").textContent).toContain("5");
    expect(tileFor("MFA adoption").textContent).toContain("36%");
  });

  it("renders the six state figures as one band", () => {
    renderDashboard({ metrics: AGGREGATE, growth: GROWTH });

    for (const label of [
      "Total accounts",
      "Active accounts",
      "Suspended",
      "Teaching accounts",
      "Pending invites",
      "MFA adoption",
    ]) {
      expect(tileFor(label), `${label} must render`).toBeTruthy();
    }
  });

  it("states the accounts it is not counting", () => {
    renderDashboard({ metrics: AGGREGATE, growth: GROWTH });

    // `historicalUsers` is the only place a soft-deleted account shows, and it
    // is reported as a difference rather than as part of the total.
    expect(tileFor("Total accounts").textContent).toContain(
      "Live accounts · 1 deleted",
    );
  });

  it("reports the security figures the aggregate carries", () => {
    renderDashboard({ metrics: AGGREGATE, growth: GROWTH });

    for (const [label, value] of [
      ["Locked accounts", "1"],
      ["Unverified emails", "4"],
      ["Failed logins (24h)", "5"],
      ["Active sessions", "6"],
      ["Without MFA", "7"],
    ]) {
      expect(statLineText(label), `${label} must render`).toContain(value);
    }

    // MFA adoption is a state tile now, so the posture panel does not restate it.
    expect(screen.getAllByText("MFA adoption")).toHaveLength(1);
    expect(screen.getByText("4 of 11 accounts")).toBeInTheDocument();
    expect(screen.getByText(/Generated /)).toBeInTheDocument();
  });

  it("summarizes each growth window from its own bars", () => {
    const { container } = renderDashboard({
      metrics: AGGREGATE,
      growth: GROWTH,
    });

    // One total per window, each the sum of that window's own bars: index 22 (3)
    // sits inside 14 and 30 but outside 7, and index 28 (1) sits inside all three.
    const totals = [...container.querySelectorAll("[data-window-days]")].map(
      (panel) => [
        panel.dataset.windowDays,
        panel.querySelector("dd").textContent,
      ],
    );

    expect(totals).toEqual([
      ["7", "1"],
      ["14", "4"],
      ["30", "4"],
    ]);
    expect(screen.getByText("Signups in the last 30 days")).toBeInTheDocument();
  });

  it("states each shared figure exactly once", () => {
    renderDashboard({ metrics: AGGREGATE, growth: GROWTH });

    // Suspended is a state tile; it is not repeated as a security line.
    expect(screen.getAllByText("Suspended")).toHaveLength(1);
    // MFA adoption is a state tile too, for the same reason.
    expect(screen.getAllByText("MFA adoption")).toHaveLength(1);
    expect(screen.getAllByText("Blocked identities")).toHaveLength(1);

    // The figures the layout removed are gone for good, not renamed.
    expect(screen.queryByText("Roles defined")).not.toBeInTheDocument();
    expect(screen.queryByText("New this week")).not.toBeInTheDocument();
    expect(screen.queryByText("Pending invitations")).not.toBeInTheDocument();
  });

  it("renders an unavailable aggregate as unavailable, not as zeros", () => {
    renderDashboard({
      metrics: {
        ...METRICS,
        available: false,
        totalUsers: null,
        historicalUsers: null,
        activeUsers: null,
        suspendedUsers: null,
        lockedUsers: null,
        unverifiedUsers: null,
        mfaEnabled: null,
        mfaAdoptionRate: null,
        activeSessions: null,
        failedLogins24h: null,
        roleDistribution: [],
      },
      growth: null,
    });

    expect(
      screen.getByText("Platform aggregates unavailable"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/An unreachable metric is not a zero/i),
    ).toBeInTheDocument();

    // The state tiles explain themselves rather than printing a 0.
    for (const label of ["Total accounts", "Active accounts", "Suspended"]) {
      expect(tileFor(label).textContent).toContain("Unavailable");
      expect(tileFor(label).textContent).not.toMatch(/\d/);
    }

    // Each affected line reads "Unavailable" - and, decisively, its value holds
    // no digit. (The label itself may: "Failed logins (24h)".)
    for (const label of [
      "Locked accounts",
      "Unverified emails",
      "Failed logins (24h)",
      "Active sessions",
    ]) {
      const line = statLineText(label);
      expect(line, `${label} must read as unavailable`).toContain(
        "Unavailable",
      );
      expect(
        line.replace(label, ""),
        `${label} must not print a number`,
      ).not.toMatch(/\d/);
    }

    // The trend and the band refuse too, rather than drawing an all-clear.
    expect(screen.getByText("Platform growth unavailable")).toBeInTheDocument();
    expect(screen.getByText(/Indicators unavailable/)).toBeInTheDocument();
    expect(
      screen.queryByText("No indicator needs attention."),
    ).not.toBeInTheDocument();
    // The "no empty state is borrowed" guard that used to close this test
    // asserted the absence of the role-distribution panel's empty state. That
    // panel was removed by decision (step 5), so the aggregate now drives no
    // list-shaped element at all and there is nothing left for it to borrow: the
    // refusals asserted above are the whole contract. Asserting the absence of a
    // string the codebase no longer contains would look like coverage without
    // being any.
  });

  it("keeps a counted zero on the page", () => {
    renderDashboard({
      metrics: {
        ...AGGREGATE,
        suspendedUsers: 0,
        failedLogins24h: 0,
        activeSessions: 0,
        historicalUsers: 11,
      },
      growth: GROWTH,
    });

    // A retrieved zero is a fact and renders as one.
    expect(tileFor("Suspended").textContent).toContain("0");
    expect(statLineText("Failed logins (24h)")).toContain("0");
    expect(statLineText("Active sessions")).toContain("0");
    // Nothing was deleted, so the tile makes no claim about deletions.
    expect(tileFor("Total accounts").textContent).toContain("Live accounts");
    expect(tileFor("Total accounts").textContent).not.toContain("deleted");
  });
});
