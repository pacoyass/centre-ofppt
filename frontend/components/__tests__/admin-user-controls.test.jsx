import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * The admin team controls.
 *
 * Everything the backend enforces is mirrored here as a rail: a privileged role
 * must not be offered to a non-superadmin, a SUPERADMIN account must not be
 * editable by a non-superadmin, and revoking access must never be one
 * accidental click away.
 */

vi.mock("@/actions/admin-users", () => ({
  assignRole: vi.fn(),
  removeRole: vi.fn(),
  revokeAccess: vi.fn(),
  updateMember: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { AdminUserAccountControls } from "@/app/admin/users/AdminUserAccountControls";
import { AdminUserRoleControls } from "@/app/admin/users/AdminUserRoleControls";

const HELD = [
  { id: "role-admin", name: "ADMIN", removable: true },
  { id: "role-teacher", name: "TEACHER", removable: false },
];

const AVAILABLE = [{ id: "role-user", name: "USER" }];

describe("AdminUserRoleControls", () => {
  it("lists every role the account holds", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={HELD}
        availableRoles={AVAILABLE}
      />,
    );

    expect(screen.getByText("ADMIN")).toBeDefined();
    expect(screen.getByText("TEACHER")).toBeDefined();
  });

  it("posts the right role id when removing one", () => {
    const { container } = render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={HELD}
        availableRoles={AVAILABLE}
      />,
    );

    const remove = screen.getByRole("button", {
      name: "Remove the ADMIN role",
    });
    const form = remove.closest("form");

    expect(form).not.toBeNull();
    expect(form.querySelector('input[name="userId"]').value).toBe("user-1");
    expect(form.querySelector('input[name="roleId"]').value).toBe("role-admin");
    expect(
      container.querySelector('input[name="roleId"][value="role-teacher"]'),
    ).toBeNull();
  });

  it("offers no removal for a role the actor may not revoke", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={HELD}
        availableRoles={AVAILABLE}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Remove the TEACHER role" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Remove the ADMIN role" }),
    ).toBeDefined();
  });

  /** A withheld id means the two backend arrays did not align. */
  it("offers no removal when the role id is missing", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={[{ id: "", name: "ADMIN", removable: true }]}
        availableRoles={[]}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Remove the ADMIN role" }),
    ).toBeNull();
    expect(screen.getByText("ADMIN")).toBeDefined();
  });

  it("only shows roles the actor is allowed to hand out", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={[]}
        availableRoles={AVAILABLE}
      />,
    );

    const select = screen.getByLabelText("Add a role");
    const options = Array.from(select.options).map((option) => option.value);

    expect(options).toContain("role-user");
    expect(options).not.toContain("role-superadmin");
    expect(screen.queryByText("SUPERADMIN")).toBeNull();
  });

  it("hides the picker when nothing is left to add", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={HELD}
        availableRoles={[]}
      />,
    );

    expect(screen.queryByLabelText("Add a role")).toBeNull();
  });

  it("replaces the controls with an explanation for a locked account", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={[{ id: "role-super", name: "SUPERADMIN", removable: false }]}
        availableRoles={[]}
        locked
      />,
    );

    expect(
      screen.getByText("Only a superadmin can change this account."),
    ).toBeDefined();
    expect(screen.queryByLabelText("Add a role")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove the/ })).toBeNull();
  });

  it("says so when an account holds no role", () => {
    render(
      <AdminUserRoleControls
        userId="user-1"
        heldRoles={[]}
        availableRoles={AVAILABLE}
      />,
    );

    expect(screen.getByText("No role")).toBeDefined();
  });
});

describe("AdminUserAccountControls", () => {
  it("names the next state, not the current one", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        holdsAdminRole
      />,
    );

    expect(screen.getByRole("button", { name: "Suspend" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Activate" })).toBeNull();
  });

  it("offers activation for a suspended account", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive={false}
        holdsAdminRole
      />,
    );

    expect(screen.getByRole("button", { name: "Activate" })).toBeDefined();
  });

  it("refuses to let an operator suspend or revoke their own account", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        isSelf
        holdsAdminRole
      />,
    );

    expect(screen.getByRole("button", { name: "Suspend" }).disabled).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Revoke admin access" }),
    ).toBeNull();
    expect(screen.getByText("This is your own account")).toBeDefined();
  });

  it("withholds every destructive control on a locked account", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        canManage={false}
        holdsAdminRole
      />,
    );

    expect(screen.getByRole("button", { name: "Suspend" }).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Save" }).disabled).toBe(true);
    expect(
      screen.queryByRole("button", { name: "Revoke admin access" }),
    ).toBeNull();
    expect(screen.getByText("Superadmin-only")).toBeDefined();
  });

  it("offers no revocation for an account with no admin role", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        holdsAdminRole={false}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Revoke admin access" }),
    ).toBeNull();
  });

  /**
   * The destructive action needs a second, explicit click — and the
   * confirmation must describe the role reset rather than a deletion.
   */
  it("requires a confirmation click before revoking, and says what it does", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        holdsAdminRole
      />,
    );

    expect(screen.queryByRole("button", { name: "Yes, revoke" })).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke admin access" }),
    );

    expect(screen.getByRole("button", { name: "Yes, revoke" })).toBeDefined();
    expect(screen.getByText(/reverts Salma to the USER role/i)).toBeDefined();
    expect(screen.getByText(/are kept/i)).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Yes, revoke" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Revoke admin access" }),
    ).toBeDefined();
  });

  it("sends the hidden user id with the revocation", () => {
    render(
      <AdminUserAccountControls
        userId="user-42"
        name="Salma"
        isActive
        holdsAdminRole
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Revoke admin access" }),
    );

    const confirm = screen.getByRole("button", { name: "Yes, revoke" });
    const form = confirm.closest("form");

    expect(form.querySelector('input[name="userId"]').value).toBe("user-42");
  });

  it("sends the inverted status when suspending", () => {
    render(
      <AdminUserAccountControls
        userId="user-1"
        name="Salma"
        isActive
        holdsAdminRole
      />,
    );

    const form = screen
      .getByRole("button", { name: "Suspend" })
      .closest("form");

    expect(form.querySelector('input[name="isActive"]').value).toBe("false");
    expect(form.querySelector('input[name="userId"]').value).toBe("user-1");
  });
});
