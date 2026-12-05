import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RolesManagerClient from "@/app/superadmin/roles/RolesManagerClient";

vi.mock("@/actions/superadmin", () => ({
  createRoleAction: vi.fn(),
  updateRoleAction: vi.fn(),
  deleteRoleAction: vi.fn(),
}));

/** Radix primitives need browser APIs jsdom does not implement. */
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

const PERMISSIONS = [
  { id: "p1", name: "users:read", description: "View accounts" },
  { id: "p2", name: "users:write", description: "Edit accounts" },
  { id: "p3", name: "roles:read", description: "View roles" },
];

const ADMIN_ROLE = {
  id: "r1",
  name: "ADMIN",
  description: "Platform administration",
  isSystem: true,
  // The DTO carries permission objects, not bare ids.
  permissions: [{ id: "p1" }, { id: "p3" }],
};

const TEACHER_ROLE = {
  id: "r2",
  name: "TEACHER",
  description: "Teaching staff",
  isSystem: false,
  permissions: [{ id: "p3" }],
};

function renderScreen({
  roles = [ADMIN_ROLE, TEACHER_ROLE],
  permissions = PERMISSIONS,
} = {}) {
  return render(
    <RolesManagerClient initialRoles={roles} allPermissions={permissions} />,
  );
}

const selectRole = (name) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));

/**
 * Turn 304 regression.
 *
 * `selectedRole` starts null, so the panel on the right renders EmptyState on
 * first paint. EmptyState renders `<Icon />`, so it must be handed a component:
 * `icon={<KeySquare />}` made React throw "Element type is invalid" and took the
 * whole route down. `initialRoles` starting empty or not is irrelevant - there
 * is no other initial state - so this path needs a rendering test, not a
 * source-level one.
 */
describe("Roles screen - renders on first paint", () => {
  it("does not crash before a role is selected", () => {
    renderScreen();
    expect(screen.getByText("No role selected")).toBeInTheDocument();
  });

  it("passes a component to EmptyState, so the icon is a real svg", () => {
    const { container } = renderScreen();
    const empty = container.querySelector('[data-slot="empty-state"]');

    expect(empty).toBeTruthy();
    // An element instead of a component throws before this can be reached.
    expect(empty.querySelector("svg")).toBeTruthy();
  });

  it("renders exactly one h1, through PageHeader", () => {
    renderScreen();
    const headings = screen.getAllByRole("heading", { level: 1 });

    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Roles & Permissions");
  });

  it("renders the create form on demand", () => {
    renderScreen();
    fireEvent.click(screen.getByRole("button", { name: "New role" }));

    // "Create role" is both the panel heading and the submit label, so scope
    // the assertion to the heading.
    expect(
      screen.getByRole("heading", { level: 2, name: "Create role" }),
    ).toBeInTheDocument();
  });
});

describe("Roles screen - selection and catalogue", () => {
  it("lists every role with its permission count", () => {
    renderScreen();

    expect(screen.getByRole("button", { name: /ADMIN/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /TEACHER/ })).toBeInTheDocument();
    expect(screen.getByText("2 permissions")).toBeInTheDocument();
    expect(screen.getByText("1 permission")).toBeInTheDocument();
  });

  it("groups the catalogue by the resource segment of the real name", () => {
    renderScreen();
    selectRole("ADMIN");

    expect(screen.getByText("Permission catalogue")).toBeInTheDocument();
    expect(screen.getByText("User management")).toBeInTheDocument();
    expect(screen.getByText("Role management")).toBeInTheDocument();
    expect(screen.getByText("users:read")).toBeInTheDocument();
    expect(screen.getByText("users:write")).toBeInTheDocument();
  });

  it("marks the selected role as current", () => {
    renderScreen();
    selectRole("ADMIN");

    expect(screen.getByRole("button", { name: /ADMIN/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("keeps the hidden roleId and permissionIds submission contract", () => {
    const { container } = renderScreen();
    selectRole("ADMIN");

    expect(container.querySelector('input[name="roleId"]').value).toBe("r1");
    // The editor submits the whole set, so the payload is the id list.
    expect(
      JSON.parse(container.querySelector('input[name="permissionIds"]').value),
    ).toEqual(["p1", "p3"]);
  });

  it("states the exact delta when a permission is toggled", () => {
    renderScreen();
    selectRole("TEACHER");

    // TEACHER is not a system role, so its permission controls are live.
    fireEvent.click(screen.getByRole("checkbox", { name: /users:read/ }));

    expect(
      screen.getByText("Unsaved authorization change"),
    ).toBeInTheDocument();
    expect(screen.getByText(/\+ users:read/)).toBeInTheDocument();
  });

  it("names a revoked permission too", () => {
    renderScreen();
    selectRole("TEACHER");

    fireEvent.click(screen.getByRole("checkbox", { name: /roles:read/ }));

    expect(screen.getByText(/\u2212 roles:read/)).toBeInTheDocument();
  });

  it("offers no unsaved-change block for a system role", () => {
    renderScreen();
    selectRole("ADMIN");

    expect(
      screen.queryByText("Unsaved authorization change"),
    ).not.toBeInTheDocument();
  });
});

describe("Roles screen - empty branches", () => {
  it("says so when there are no roles yet", () => {
    renderScreen({ roles: [] });

    expect(screen.getByText("No roles yet.")).toBeInTheDocument();
    expect(screen.getByText("0 roles")).toBeInTheDocument();
  });

  it("says so when the permission catalogue is empty", () => {
    renderScreen({ permissions: [] });
    selectRole("ADMIN");

    expect(screen.getByText("No permissions defined.")).toBeInTheDocument();
  });
});
