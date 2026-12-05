import { render, screen, within } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/teacher/classes` — the class list.
 *
 * These are behavioural tests, not markup tests: every assertion is written
 * against text and ARIA roles so the page can be re-skinned onto the shared
 * primitives (`PageHeader`, `StatusPill`, `EmptyState`, `Pagination`) without
 * rewriting them. What they pin is the behaviour that must survive a redesign:
 *
 *   - a failed request is never rendered as "you have no classes";
 *   - an empty result keeps its four copy variants;
 *   - the URL is the only state, and pagination preserves it;
 *   - the guards still redirect.
 *
 * Before this file the page had none of that: `classes-feature.test.js` guards
 * the data rails by reading the source, which cannot catch a broken render.
 */

const { redirectMock, pushMock, refreshMock } = vi.hoisted(() => ({
  redirectMock: vi.fn(),
  pushMock: vi.fn(),
  refreshMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url) => {
    redirectMock(url);
    const error = new Error(`NEXT_REDIRECT;${url}`);
    error.digest = `NEXT_REDIRECT;${url}`;
    throw error;
  },
  // `ClassesToolbar` is a client component rendered inside the page, so its
  // router hook has to exist for the server component to render at all.
  useRouter: () => ({ push: pushMock, refresh: refreshMock, replace: vi.fn() }),
}));

vi.mock("server-only", () => ({}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
}));

vi.mock("@/actions/auth-queries", () => ({
  fetchUser: vi.fn(),
}));

vi.mock("@/actions/class-queries", () => ({
  fetchClasses: vi.fn(),
  fetchClass: vi.fn(),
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

/** One row in the shape `mapToClassDTO` produces. */
const classRow = (overrides = {}) => ({
  id: "class-1",
  name: "Réseaux A",
  code: "R1",
  description: "",
  status: "ACTIVE",
  academicYearId: null,
  studentCount: 12,
  assessmentCount: 3,
  archivedAt: null,
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-21T10:00:00.000Z",
  ...overrides,
});

/**
 * The total tile, found by its own hint rather than by its number, so an
 * assertion about the count can never be satisfied by a table cell.
 */
const statTile = () =>
  screen
    .getByText("Matching the current filters")
    .closest('[data-slot="stat-tile"]');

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

async function renderClasses(searchParams) {
  const { default: TeacherClassesPage } = await import(
    "@/app/teacher/classes/page.jsx"
  );
  render(
    await TeacherClassesPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("/teacher/classes — access control", () => {
  it("redirects an unauthenticated visitor to the login page", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(null);

    await expect(renderClasses({})).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });

  it("redirects an account without the TEACHER capability", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    fetchUser.mockResolvedValue(PLAIN_USER);

    await expect(renderClasses({})).rejects.toThrow(/NEXT_REDIRECT/);
    // The gate sends it to its own home, never to a teacher route.
    expect(redirectMock).toHaveBeenCalledTimes(1);
    expect(redirectMock.mock.calls[0][0]).not.toBe("/teacher/classes");
  });

  it("redirects when the DAL reports an expired session", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue({
      state: "unauthenticated",
      page: pageResult().page,
    });

    await expect(renderClasses({})).rejects.toThrow(/NEXT_REDIRECT/);
    expect(redirectMock).toHaveBeenCalledWith("/auth/login");
  });
});

describe("/teacher/classes — the populated list", () => {
  it("renders each row with its name, code, status and backend counters", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({
        items: [
          classRow(),
          classRow({
            id: "class-2",
            name: "Systèmes B",
            code: "S2",
            status: "ARCHIVED",
            studentCount: 0,
            assessmentCount: 1,
          }),
        ],
        total: 2,
        totalPages: 1,
      }),
    );

    await renderClasses({});

    expect(
      screen.getByRole("heading", { level: 1, name: "Classes" }),
    ).toBeDefined();
    expect(screen.getByText("Réseaux A")).toBeDefined();
    expect(screen.getByText("R1")).toBeDefined();
    expect(screen.getByText("Systèmes B")).toBeDefined();
    expect(screen.getByText("S2")).toBeDefined();
    // The counters come from the backend, never recomputed here.
    expect(screen.getByText("12")).toBeDefined();
    expect(screen.getByText("3")).toBeDefined();
    // Both statuses render with their own label. Scoped to the table: the
    // toolbar also has a filter button called "Active".
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Active")).toBeDefined();
    expect(table.getByText("Archived")).toBeDefined();
    // A zero counter is a real zero, not an absence.
    expect(screen.getByText("0")).toBeDefined();
  });

  it("links each class name and offers View, plus Edit only while active", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({
        items: [
          classRow({ id: "class-1" }),
          classRow({ id: "class-2", name: "Archived one", status: "ARCHIVED" }),
        ],
        total: 2,
        totalPages: 1,
      }),
    );

    await renderClasses({});

    expect(screen.getByText("Réseaux A").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/classes/class-1"),
    );
    // Two rows, each with its own View link.
    expect(screen.getAllByText("View")).toHaveLength(2);
    // Edit exists for the active class only (BR-1.6: an archived class is
    // readable but not editable).
    expect(screen.getAllByText("Edit")).toHaveLength(1);
    expect(screen.getByText("Edit").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/classes/class-1/edit"),
    );
  });

  it("renders the description the DTO already carried", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({
        items: [
          classRow({ id: "class-1", description: "Réseaux locaux et VLAN" }),
          classRow({
            id: "class-2",
            name: "Sans description",
            description: "",
          }),
        ],
        total: 2,
        totalPages: 1,
      }),
    );

    await renderClasses({});

    // The row that has one shows it; the row with an empty string renders
    // nothing at all rather than an empty line.
    expect(screen.getAllByText("Réseaux locaux et VLAN")).toHaveLength(1);
  });

  it("labels the archive date on an archived row, and only there", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({
        items: [
          classRow({ id: "class-1", createdAt: "2026-11-20T10:00:00.000Z" }),
          classRow({
            id: "class-2",
            name: "Archived one",
            status: "ARCHIVED",
            createdAt: "2026-11-02T10:00:00.000Z",
            archivedAt: "2026-11-25T10:00:00.000Z",
          }),
        ],
        total: 2,
        totalPages: 1,
      }),
    );

    await renderClasses({});

    // One labelled second date, on the archived row only.
    expect(screen.getAllByText(/Archived 25 Nov 2026/)).toHaveLength(1);
    // The active row keeps a single date and never claims to be archived.
    expect(screen.queryByText(/Archived 20 Nov 2026/)).toBeNull();
  });
});

describe("/teacher/classes — the empty and error states are different", () => {
  it("shows the first-class copy when the teacher genuinely has none", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({});

    expect(screen.getByText("No classes yet")).toBeDefined();
    expect(screen.getByText("Create a class")).toBeDefined();
    // Nothing to clear: the default view is already unfiltered.
    expect(screen.queryByText("Clear filters")).toBeNull();
  });

  it("names the archived filter when that view is empty", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ status: "ARCHIVED" });

    expect(screen.getByText("No archived classes")).toBeDefined();
    expect(screen.getByText("Clear filters")).toBeDefined();
  });

  it("echoes the search term and offers a way out when nothing matches", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ q: "réseaux" });

    expect(screen.getByText("No class matches that search")).toBeDefined();
    expect(screen.getByText(/réseaux/)).toBeDefined();
    expect(screen.getByText("Clear filters")).toBeDefined();
  });

  it("renders a failed request as a retryable error, never as an empty list", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue({
      state: "error",
      page: pageResult().page,
      message: "Request failed with status 503",
    });

    await renderClasses({});

    const alert = screen.getByRole("alert");
    expect(alert).toBeDefined();
    expect(screen.getByText("Classes could not be loaded")).toBeDefined();
    expect(screen.getByText("Request failed with status 503")).toBeDefined();
    // The failure is NOT disguised as an empty list.
    expect(screen.queryByText("No classes yet")).toBeNull();
    expect(screen.getByText("Try again").closest("a")).toHaveProperty(
      "href",
      expect.stringContaining("/teacher/classes"),
    );
  });
});

describe("/teacher/classes — the URL is the only state", () => {
  it("passes the normalized query to the action", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ status: "ARCHIVED", q: "  réseaux  ", page: "2" });

    expect(fetchClasses).toHaveBeenCalledWith({
      page: 2,
      limit: 20,
      status: "ARCHIVED",
      search: "réseaux",
      sort: "createdAt",
      order: "desc",
    });
  });

  it("falls back to ACTIVE, page 1 and no search for junk params", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ status: "NONSENSE", page: "-4" });

    expect(fetchClasses).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
      status: "ACTIVE",
      search: undefined,
      sort: "createdAt",
      order: "desc",
    });
  });

  it("passes the ordering the URL asked for", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ sort: "students", order: "asc" });

    // Both halves reach the action: the field and the direction.
    expect(fetchClasses).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "students", order: "asc" }),
    );
  });

  it("refuses an ordering the backend would reject", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    // Mirrors `CLASS_SORT_FIELDS` / `CLASS_ORDERS`; anything else is the default,
    // never a value forwarded to the API.
    await renderClasses({ sort: "password", order: "sideways" });

    expect(fetchClasses).toHaveBeenCalledWith(
      expect.objectContaining({ sort: "createdAt", order: "desc" }),
    );
  });

  it("preserves status, search and page across pagination", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({ items: [classRow()], total: 60, page: 2, totalPages: 3 }),
    );

    await renderClasses({ status: "ARCHIVED", q: "réseaux", page: "2" });

    const previous = screen.getByText("Previous").closest("a");
    const next = screen.getByText("Next").closest("a");

    // Page rolled forward, filters untouched. `pageHref` deliberately omits
    // `page=1`, so going back to the first page yields a shorter URL rather
    // than an explicit one.
    expect(next.href).toContain("page=3");
    expect(previous.href).not.toContain("page=");
    for (const link of [previous, next]) {
      expect(link.href).toContain("status=ARCHIVED");
      expect(link.href).toContain("q=");
    }
  });

  it("carries the ordering through pagination", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({ items: [classRow()], total: 40, page: 2, totalPages: 2 }),
    );

    await renderClasses({ sort: "name", order: "asc", page: "2" });

    // The footer kept the pagination position when the count moved out of it.
    expect(screen.getByText(/Page 2 of 2/)).toBeDefined();
    const next = screen.queryByText("Next");
    const previous = screen.getByText("Previous").closest("a");

    // Page 2 of 2: nothing forward, and nothing about the ordering changes.
    expect(next).toBeNull();
    expect(previous.href).toContain("sort=name");
    expect(previous.href).toContain("order=asc");
    expect(previous.href).not.toContain("page=");
  });

  it("shows the total in a stat tile and hides the pager on a single page", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(
      pageResult({ items: [classRow()], total: 1, totalPages: 1 }),
    );

    await renderClasses({});

    expect(screen.queryByText("Previous")).toBeNull();
    expect(screen.queryByText("Next")).toBeNull();
    // The count moved out of the footer and into the tile, once. It comes from
    // the response the page already made: no second request, no derived figure.
    expect(fetchClasses).toHaveBeenCalledTimes(1);
    expect(statTile().textContent).toContain("1");
    expect(screen.getAllByText("1")).toHaveLength(1);
    // The footer bar is pagination-only, so a single page renders no bar.
    expect(screen.queryByText(/Page 1 of 1/)).toBeNull();
  });

  it("hands the tile a null total on a failed read, never a fake zero", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue({
      state: "error",
      page: pageResult().page,
      message: "Request failed with status 503",
    });

    await renderClasses({});

    // `EMPTY_PAGE.total` is 0, but a failed read must not claim "0 classes" —
    // the primitive's em dash plus its screen-reader text is the honest answer.
    const tile = statTile();
    expect(tile.textContent).toContain("—");
    expect(tile.textContent).toContain("Not available");
    expect(tile.textContent).not.toContain("0");
  });
});

describe("/teacher/classes — the toolbar is reachable without JavaScript", () => {
  it("renders a GET form carrying the current status, and the three filters", async () => {
    const { fetchUser } = await import("@/actions/auth-queries");
    const { fetchClasses } = await import("@/actions/class-queries");
    fetchUser.mockResolvedValue(TEACHER_USER);
    fetchClasses.mockResolvedValue(pageResult());

    await renderClasses({ status: "ARCHIVED" });

    // A plain GET form still filters when the SPA path has not hydrated.
    const form = document.querySelector('form[action="/teacher/classes"]');
    expect(form).not.toBeNull();
    expect(form.getAttribute("method")).toBe("get");
    expect(form.querySelector('input[name="status"]').value).toBe("ARCHIVED");
    expect(form.querySelector('input[name="q"]')).not.toBeNull();
    // Ordering is part of the same GET form, so it survives without JavaScript.
    expect(form.querySelector('select[name="sort"]').value).toBe("createdAt");
    expect(form.querySelector('select[name="order"]').value).toBe("desc");
    expect(
      [...form.querySelectorAll('select[name="sort"] option')].map(
        (option) => option.value,
      ),
    ).toEqual(["createdAt", "name", "students"]);
    expect(
      [...form.querySelectorAll('select[name="order"] option')].map(
        (option) => option.value,
      ),
    ).toEqual(["desc", "asc"]);

    for (const label of ["Active", "Archived", "All"]) {
      expect(screen.getByRole("button", { name: label })).toBeDefined();
    }
  });
});
