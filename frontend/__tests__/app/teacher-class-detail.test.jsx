import { render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher/classes/[classId]` — one owned class.
 *
 * Behavioural tests: every assertion is written against text and ARIA, so the
 * page can be migrated onto the shared primitives (`PageHeader`, `StatusPill`,
 * `StatGrid`, `Card`) without rewriting this file. What they pin is the page's
 * own contract — the wording, the four measurements, the roster wiring, the
 * archived gate, and the difference between "not found" and "failed".
 *
 * The four client forms are stubbed. Two reasons, both deliberate:
 *
 *   1. Each one imports a `"use server"` action module; rendering them for real
 *      would make this a test of the form internals, which is not what the page
 *      owns.
 *   2. The page's contract is *which* form it renders and *with what* — archived
 *      closes creation and disables enrolment. A stub that records its props
 *      asserts exactly that, instead of inferring it from a button's label.
 */

const { redirectMock, notFoundMock } = vi.hoisted(() => ({
  redirectMock: vi.fn(),
  notFoundMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url) => {
    redirectMock(url);
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
  notFound: () => {
    notFoundMock();
    const error = new Error("NEXT_NOT_FOUND");
    error.digest = "NEXT_NOT_FOUND";
    throw error;
  },
}));

vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/actions/auth-queries", () => ({ fetchUser: vi.fn() }));
vi.mock("@/actions/class-queries", () => ({ fetchClass: vi.fn() }));

vi.mock("@/components/students/StudentForm", () => ({
  StudentForm: ({ classId }) =>
    React.createElement("div", {
      "data-testid": "student-form",
      "data-class-id": classId,
    }),
}));

vi.mock("@/components/classes/ClassLifecycleForm", () => ({
  ClassLifecycleForm: ({ classId, status }) =>
    React.createElement("div", {
      "data-testid": "lifecycle-form",
      "data-class-id": classId,
      "data-status": status,
    }),
}));

vi.mock("@/app/teacher/classes/[classId]/EnrollStudentForm", () => ({
  EnrollStudentForm: ({ classId, disabled }) =>
    React.createElement("div", {
      "data-testid": "enroll-form",
      "data-class-id": classId,
      "data-disabled": String(disabled),
    }),
}));

vi.mock("@/app/teacher/classes/[classId]/EnrollmentStatusForm", () => ({
  EnrollmentStatusForm: ({ enrollmentId, classId, status }) =>
    React.createElement("div", {
      "data-testid": "enrollment-status-form",
      "data-enrollment-id": enrollmentId,
      "data-class-id": classId,
      "data-status": status,
    }),
}));

const TEACHER_USER = {
  id: "user-teacher",
  name: "Terry Teacher",
  email: "teacher@test.invalid",
  role: "TEACHER",
  roles: ["TEACHER"],
};

const PLAIN_USER = { ...TEACHER_USER, role: "USER", roles: ["USER"] };

/** The shape `mapToClassDetailDTO` produces: the summary plus its roster. */
const classRecord = (overrides = {}) => ({
  id: "class-1",
  name: "Réseaux A",
  code: "R1",
  description: "Le réseau local du groupe A.",
  status: "ACTIVE",
  academicYearId: null,
  studentCount: 2,
  assessmentCount: 3,
  archivedAt: null,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-21T10:00:00.000Z",
  roster: [],
  ...overrides,
});

/** One row in the shape `mapToRosterEntryDTO` produces. */
const rosterEntry = (overrides = {}) => ({
  enrollmentId: "enr-1",
  studentProfileId: "sp-1",
  studentNumber: "2026-0001",
  firstName: "Yassine",
  lastName: "Ayadi",
  enrollmentStatus: "ACTIVE",
  enrolledAt: "2026-11-20T10:00:00.000Z",
  endedAt: null,
  ...overrides,
});

const ok = (record = classRecord()) => ({ state: "ok", class: record });

/**
 * Returns a caller for the page, and nothing else. It must not seed the mocks:
 * the guard tests set `fetchUser` themselves, and a helper that overwrote it
 * would silently test the happy path instead of the guard.
 */
async function loadPage(classId = "class-1") {
  const { default: TeacherClassDetailPage } = await import(
    "@/app/teacher/classes/[classId]/page.jsx"
  );
  return () => TeacherClassDetailPage({ params: Promise.resolve({ classId }) });
}

/** Renders the page for a given DAL result. */
async function renderDetail(record, { classId = "class-1" } = {}) {
  const { fetchUser } = await import("@/actions/auth-queries");
  const { fetchClass } = await import("@/actions/class-queries");
  fetchUser.mockResolvedValue(TEACHER_USER);
  fetchClass.mockResolvedValue(ok(record));

  const { default: TeacherClassDetailPage } = await import(
    "@/app/teacher/classes/[classId]/page.jsx"
  );
  render(
    await TeacherClassDetailPage({ params: Promise.resolve({ classId }) }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/teacher/classes/[classId] — access control", () => {
  it("redirects an unauthenticated visitor to the login page", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClass } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(null);

    const renderPage = await loadPage();
    fetchClass.mockResolvedValue(ok());

    await expect(renderPage()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });

  it("redirects an account without the TEACHER capability", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClass } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(PLAIN_USER);

    const renderPage = await loadPage();
    fetchClass.mockResolvedValue(ok());

    await expect(renderPage()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledTimes(1);
    expect(redirectMock.mock.calls[0][0]).not.toContain("/teacher/classes/");
  });

  it("redirects when the DAL reports an expired session", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClass } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClass.mockResolvedValue({ state: "unauthenticated", class: null });

    const { default: Page } = await import(
      "@/app/teacher/classes/[classId]/page.jsx"
    );

    await expect(
      Page({ params: Promise.resolve({ classId: "class-1" }) }),
    ).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });
});

describe("/teacher/classes/[classId] — not-found is not an error", () => {
  it("answers notFound() instead of rendering an error", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClass } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClass.mockResolvedValue({ state: "not-found", class: null });

    const { default: Page } = await import(
      "@/app/teacher/classes/[classId]/page.jsx"
    );

    await expect(
      Page({ params: Promise.resolve({ classId: "someone-elses" }) }),
    ).rejects.toThrow(/NEXT_NOT_FOUND/);
    // A class that is not yours is a 404, never a recoverable alert.
    expect(notFoundMock).toHaveBeenCalledTimes(1);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("renders the alert — and no 404 — when the read fails", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClass } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClass.mockResolvedValue({
      state: "error",
      class: null,
      message: "Request failed with status 503",
    });

    const { default: Page } = await import(
      "@/app/teacher/classes/[classId]/page.jsx"
    );
    render(await Page({ params: Promise.resolve({ classId: "class-1" }) }));

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeDefined();
    expect(screen.getByText("This class could not be loaded")).toBeDefined();
    expect(screen.getByText("Request failed with status 503")).toBeDefined();
    expect(screen.getByText("Try again").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/classes/class-1"),
    );
  });
});

describe("/teacher/classes/[classId] — the header", () => {
  it("shows the class name as the page heading, with its code and status", async () => {
    await renderDetail(classRecord());

    expect(
      screen.getByRole("heading", { level: 1, name: "Réseaux A" }),
    ).toBeDefined();
    expect(screen.getByText("R1")).toBeDefined();
    expect(screen.getByText("Active")).toBeDefined();
    // Per BR-1.8 a class is archived, never deleted, so the code and the status
    // both stay visible whatever the state.
    expect(screen.queryByText("Archived")).toBeNull();
  });

  it("offers the way back to the class list", async () => {
    await renderDetail(classRecord());

    // The back affordance is the breadcrumb trail, not a bespoke link.
    const trail = within(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    );
    expect(trail.getByText("Classes").closest("a").getAttribute("href")).toBe(
      "/teacher/classes",
    );
    // The trail's last entry is the current page, so it is text, not a link.
    const current = trail.getByText("Réseaux A");
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.closest("a")).toBeNull();
  });

  it("links the class-specific import workflow", async () => {
    await renderDetail(classRecord());

    // Import is per class: the route carries the id, and there is no global one.
    expect(
      screen.getByText("Import students").closest("a").getAttribute("href"),
    ).toBe("/teacher/classes/class-1/import");
  });

  it("offers Edit while active and withdraws it once archived", async () => {
    await renderDetail(classRecord());
    expect(screen.getByText("Edit").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/classes/class-1/edit"),
    );
  });

  it("has no Edit link on an archived class", async () => {
    await renderDetail(
      classRecord({
        status: "ARCHIVED",
        archivedAt: "2026-11-25T10:00:00.000Z",
      }),
    );

    expect(screen.queryByText("Edit")).toBeNull();
    // Import creates accounts and enrollments, so an archived class offers
    // neither — the archived-state contract is unchanged.
    expect(screen.queryByText("Import students")).toBeNull();
    // The lifecycle control is still offered, because restoring is the way out.
    expect(screen.getByTestId("lifecycle-form")).toHaveProperty(
      "dataset",
      expect.objectContaining({ status: "ARCHIVED", classId: "class-1" }),
    );
  });
});

describe("/teacher/classes/[classId] — the four measurements", () => {
  it("reports the backend counters and the real dates", async () => {
    await renderDetail(classRecord());

    expect(screen.getByText("Students")).toBeDefined();
    expect(screen.getByText("2")).toBeDefined();
    expect(screen.getByText("Enrolled in this class")).toBeDefined();

    expect(screen.getByText("Assessments")).toBeDefined();
    expect(screen.getByText("3")).toBeDefined();
    expect(screen.getByText("Assessment versions assigned")).toBeDefined();

    expect(screen.getByText("Created")).toBeDefined();
    expect(screen.getByText(/20 Nov 2026/)).toBeDefined();
  });

  it("labels the last measurement by the class state", async () => {
    await renderDetail(classRecord());

    // Active: "Last updated", with the timestamp as its detail line.
    expect(screen.getByText("Last updated")).toBeDefined();
    expect(screen.queryByText("Archived on")).toBeNull();
  });

  it("relabels the last measurement on an archived class", async () => {
    await renderDetail(
      classRecord({
        status: "ARCHIVED",
        archivedAt: "2026-11-25T10:00:00.000Z",
      }),
    );

    expect(screen.getByText("Archived on")).toBeDefined();
    expect(screen.getByText(/25 Nov 2026/)).toBeDefined();
    expect(screen.queryByText("Last updated")).toBeNull();
  });
});

describe("/teacher/classes/[classId] — the roster", () => {
  it("renders each enrolled student with its number, name and status", async () => {
    await renderDetail(
      classRecord({
        studentCount: 2,
        roster: [
          rosterEntry(),
          rosterEntry({
            enrollmentId: "enr-2",
            studentProfileId: "sp-2",
            studentNumber: "2026-0002",
            firstName: "Sara",
            lastName: "Bennani",
            enrollmentStatus: "WITHDRAWN",
            endedAt: "2026-11-24T10:00:00.000Z",
          }),
        ],
      }),
    );

    const table = within(screen.getByRole("table"));
    expect(table.getByText("2026-0001")).toBeDefined();
    expect(table.getByText("Ayadi Yassine")).toBeDefined();
    expect(table.getByText("2026-0002")).toBeDefined();
    expect(table.getByText("Bennani Sara")).toBeDefined();
    // Statuses are translated to their labels, not printed raw.
    expect(table.getByText("Active")).toBeDefined();
    expect(table.getByText("Withdrawn")).toBeDefined();
  });

  it("links a student name to that student's page", async () => {
    await renderDetail(classRecord({ roster: [rosterEntry()] }));

    expect(screen.getByText("Ayadi Yassine").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/students/sp-1"),
    );
  });

  it("gives each roster row an enrollment control bound to its own enrollment", async () => {
    await renderDetail(
      classRecord({
        roster: [
          rosterEntry(),
          rosterEntry({ enrollmentId: "enr-2", studentProfileId: "sp-2" }),
        ],
      }),
    );

    const controls = screen.getAllByTestId("enrollment-status-form");
    expect(controls).toHaveLength(2);
    expect(controls[0].dataset.enrollmentId).toBe("enr-1");
    expect(controls[1].dataset.enrollmentId).toBe("enr-2");
    // Each row acts on the class it is rendered in.
    for (const control of controls) {
      expect(control.dataset.classId).toBe("class-1");
    }
  });

  it("says so when nothing is enrolled yet", async () => {
    await renderDetail(classRecord({ roster: [], studentCount: 0 }));

    expect(
      screen.getByText("No students are enrolled in this class yet."),
    ).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("warns when the roster is a truncated first page", async () => {
    await renderDetail(
      classRecord({ studentCount: 40, roster: [rosterEntry()] }),
    );

    expect(screen.getByText(/Showing 1 of 40 enrolled students/)).toBeDefined();
    expect(screen.getByText(/first page only/)).toBeDefined();
  });

  it("stays quiet when the roster is complete", async () => {
    await renderDetail(
      classRecord({ studentCount: 1, roster: [rosterEntry()] }),
    );

    expect(screen.queryByText(/first page only/)).toBeNull();
  });
});

describe("/teacher/classes/[classId] — the archived gate", () => {
  it("keeps creating students while the class is active", async () => {
    await renderDetail(classRecord());

    expect(screen.getByText("Add a new student")).toBeDefined();
    expect(screen.getByTestId("student-form")).toHaveProperty(
      "dataset",
      expect.objectContaining({ classId: "class-1" }),
    );
    expect(screen.getByTestId("enroll-form").dataset.disabled).toBe("false");
    expect(screen.queryByText(/Restore it to add students/)).toBeNull();
  });

  it("closes creation and disables enrolment once archived", async () => {
    await renderDetail(
      classRecord({
        status: "ARCHIVED",
        archivedAt: "2026-11-25T10:00:00.000Z",
      }),
    );

    // No creation form at all, and an explicit reason instead of a dead input.
    expect(screen.queryByTestId("student-form")).toBeNull();
    expect(screen.getByText(/Restore it to add students/)).toBeDefined();
    // Enrolment stays mounted but disabled, which is what the form is told.
    expect(screen.getByTestId("enroll-form").dataset.disabled).toBe("true");
  });

  it("explains what an archived class still allows", async () => {
    // The roster has to actually exist for "stay readable" to mean anything.
    await renderDetail(
      classRecord({
        status: "ARCHIVED",
        archivedAt: "2026-11-25T10:00:00.000Z",
        studentCount: 1,
        roster: [rosterEntry()],
      }),
    );

    // Two paragraphs open with "This class is archived." — the banner and the
    // notice that replaces the creation form — so match the banner by its own
    // continuation rather than by that shared opening.
    expect(screen.getByText(/roster and history stay readable/)).toBeDefined();
    expect(
      screen.getByText(/accepts no new enrolments or assessments/),
    ).toBeDefined();
    // Readability is not affected: the roster and its counters still render.
    expect(screen.getByText("Roster")).toBeDefined();
    expect(screen.getByTestId("enrollment-status-form")).toBeDefined();
  });

  it("says nothing about archiving on an active class", async () => {
    await renderDetail(classRecord());

    expect(screen.queryByText(/This class is archived\./)).toBeNull();
  });
});

describe("/teacher/classes/[classId] — the description", () => {
  it("renders the description", async () => {
    await renderDetail(classRecord({ description: "Le réseau local." }));

    expect(screen.getByText("Description")).toBeDefined();
    expect(screen.getByText("Le réseau local.")).toBeDefined();
  });

  it("substitutes a sentence when there is none", async () => {
    await renderDetail(classRecord({ description: "" }));

    expect(screen.getByText("No description has been added.")).toBeDefined();
  });
});
