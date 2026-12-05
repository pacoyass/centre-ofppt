import { render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher/students` and `/teacher/students/[studentProfileId]`.
 *
 * Neither page had any behavioural test before this file, which is why two
 * defects survived on them:
 *
 *   1. The list deliberately rendered the student's name as **plain text**,
 *      justified by a comment claiming "there is no student details route". That
 *      comment was false — `app/teacher/students/[studentProfileId]/page.jsx`
 *      exists and the class roster already links to it — so the index was the one
 *      surface that could not reach a page it owns.
 *   2. The detail page told the teacher "Assessments do not exist yet, so this
 *      stays at zero". Assessments have existed since slice 3 of this redesign,
 *      so the copy was stale and misinforming.
 *
 * The remaining assertions pin behaviour that must survive the re-skin: a failed
 * read is never drawn as an empty list, and pagination preserves the filters.
 */

const { redirectMock } = vi.hoisted(() => ({ redirectMock: vi.fn() }));

vi.mock("next/navigation", () => ({
  redirect: (url) => {
    redirectMock(url);
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
  notFound: () => {
    const error = new Error("NEXT_NOT_FOUND");
    error.digest = "NEXT_NOT_FOUND";
    throw error;
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/actions/auth-queries", () => ({ fetchUser: vi.fn() }));
vi.mock("@/actions/student-queries", () => ({
  fetchStudents: vi.fn(),
  fetchStudent: vi.fn(),
}));

// The profile form is a client component with its own action wiring; it is not
// under test and stubbing it keeps this file about the pages.
vi.mock("@/components/students/StudentForm", () => ({
  StudentForm: ({ mode }) =>
    React.createElement("div", { "data-testid": "student-form" }, mode),
}));

const TEACHER_USER = {
  id: "user-teacher",
  name: "Terry Teacher",
  email: "teacher@test.invalid",
  role: "TEACHER",
  roles: ["TEACHER"],
  mfaEnabled: false,
};

/** One row in the shape `mapToStudentListEntryDTO` produces. */
const studentRow = (overrides = {}) => ({
  id: "sp-1",
  studentNumber: "2026-0001",
  firstName: "Yassine",
  lastName: "Ayadi",
  email: "yassine.ayadi@example.invalid",
  createdAt: "2026-11-20T10:00:00.000Z",
  classes: [
    {
      classGroupId: "class-1",
      name: "Réseaux A",
      code: "R1",
      status: "ACTIVE",
      enrolledAt: "2026-11-20T10:00:00.000Z",
    },
  ],
  ...overrides,
});

const pageResult = (overrides = {}) => ({
  state: "ok",
  page: {
    items: [],
    total: 0,
    page: 1,
    limit: 20,
    totalPages: 0,
    ...overrides,
  },
});

async function renderStudentsList(searchParams, user = TEACHER_USER) {
  const { fetchUser } = await import("@/actions/auth-queries");
  fetchUser.mockResolvedValue(user);

  const { default: TeacherStudentsPage } = await import(
    "@/app/teacher/students/page.jsx"
  );

  render(
    await TeacherStudentsPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

const studentDetail = (overrides = {}) => ({
  id: "sp-1",
  studentNumber: "2026-0001",
  firstName: "Yassine",
  lastName: "Ayadi",
  email: "yassine.ayadi@example.invalid",
  createdAt: "2026-11-20T10:00:00.000Z",
  summary: { attempts: 0 },
  enrollments: [
    {
      id: "enr-1",
      classGroupId: "class-1",
      status: "ACTIVE",
      enrolledAt: "2026-11-20T10:00:00.000Z",
      endedAt: null,
    },
  ],
  ...overrides,
});

async function renderStudentDetail(result) {
  const { fetchUser } = await import("@/actions/auth-queries");
  const { fetchStudent } = await import("@/actions/student-queries");
  fetchUser.mockResolvedValue(TEACHER_USER);
  fetchStudent.mockResolvedValue(result);

  const { default: TeacherStudentDetailPage } = await import(
    "@/app/teacher/students/[studentProfileId]/page.jsx"
  );

  render(
    await TeacherStudentDetailPage({
      params: Promise.resolve({ studentProfileId: "sp-1" }),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/teacher/students — the populated list", () => {
  it("renders the student, their number, email and classes", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(
      pageResult({ items: [studentRow()], total: 1, totalPages: 1 }),
    );

    await renderStudentsList({});

    expect(
      screen.getByRole("heading", { level: 1, name: "Students" }),
    ).toBeDefined();
    expect(screen.getByText("Ayadi Yassine")).toBeDefined();
    expect(screen.getByText("2026-0001")).toBeDefined();
    expect(screen.getByText("yassine.ayadi@example.invalid")).toBeDefined();
    expect(screen.getByText("Réseaux A")).toBeDefined();
  });

  it("links each student name to their detail page", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(
      pageResult({ items: [studentRow()], total: 1, totalPages: 1 }),
    );

    await renderStudentsList({});

    // The regression: this used to be plain text, on a false premise.
    const link = screen.getByText("Ayadi Yassine").closest("a");
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe("/teacher/students/sp-1");
  });

  it("keeps a missing email as an em dash rather than an empty cell", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(
      pageResult({
        items: [studentRow({ email: null })],
        total: 1,
        totalPages: 1,
      }),
    );

    await renderStudentsList({});

    expect(within(screen.getByRole("table")).getByText("—")).toBeDefined();
  });
});

describe("/teacher/students — empty and error states stay distinct", () => {
  it("shows the empty state when the teacher genuinely has no students", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(pageResult());

    await renderStudentsList({});

    expect(screen.getByText("No students yet")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders a failed read as an alert, never as an empty list", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue({
      state: "error",
      page: pageResult().page,
      message: "Request failed with status 503",
    });

    await renderStudentsList({});

    const alert = screen.getByRole("alert");
    expect(alert).toBeDefined();
    expect(screen.getByText("Students could not be loaded")).toBeDefined();
    expect(screen.getByText("Request failed with status 503")).toBeDefined();
    // The failure is NOT disguised as an empty roster.
    expect(screen.queryByText("No students yet")).toBeNull();
  });

  it("redirects an account without the TEACHER capability", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(pageResult());

    await expect(
      renderStudentsList(
        {},
        { ...TEACHER_USER, role: "USER", roles: ["USER"] },
      ),
    ).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledTimes(1);
    // The gate never sends it to a teacher route.
    expect(redirectMock.mock.calls[0][0]).not.toBe("/teacher/students");
  });
});

describe("/teacher/students — the URL is the only state", () => {
  it("passes the normalized query to the action", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(pageResult());

    await renderStudentsList({
      status: "WITHDRAWN",
      q: "  ayadi  ",
      page: "2",
    });

    expect(fetchStudents).toHaveBeenCalledWith({
      page: 2,
      limit: 20,
      status: "WITHDRAWN",
      search: "ayadi",
    });
  });

  it("carries status and search through pagination", async () => {
    const { fetchStudents } = await import("@/actions/student-queries");
    fetchStudents.mockResolvedValue(
      pageResult({
        items: [studentRow()],
        total: 60,
        page: 2,
        totalPages: 3,
      }),
    );

    await renderStudentsList({ status: "COMPLETED", q: "ayadi", page: "2" });

    const next = screen.getByText("Next").closest("a");
    expect(next.getAttribute("href")).toContain("page=3");
    expect(next.getAttribute("href")).toContain("status=COMPLETED");
    expect(next.getAttribute("href")).toContain("q=ayadi");
  });
});

describe("/teacher/students/[studentProfileId] — the profile", () => {
  it("renders the student, their number and their enrollments", async () => {
    await renderStudentDetail({ state: "ok", student: studentDetail() });

    expect(
      screen.getByRole("heading", { level: 1, name: "Ayadi Yassine" }),
    ).toBeDefined();
    expect(screen.getByText("2026-0001")).toBeDefined();

    const table = within(screen.getByRole("table"));
    expect(table.getByText("class-1")).toBeDefined();
    expect(table.getByText("Active")).toBeDefined();
  });

  it("no longer claims assessments do not exist", async () => {
    await renderStudentDetail({ state: "ok", student: studentDetail() });

    // The stale copy was false: assessments exist and are counted elsewhere.
    expect(screen.queryByText(/do not exist yet/i)).toBeNull();
    expect(screen.getByText("Graded attempts")).toBeDefined();
  });

  it("renders a failed read as an alert, never as a blank profile", async () => {
    await renderStudentDetail({
      state: "error",
      message: "Request failed with status 503",
    });

    expect(screen.getByRole("alert")).toBeDefined();
    expect(screen.getByText("This student could not be loaded")).toBeDefined();
  });
});
