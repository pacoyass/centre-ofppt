import { describe, expect, it } from "vitest";
import {
  getAvailableWorkspaces,
  getWorkspaceForPath,
} from "@/lib/workspaces/workspaces";

const userWith = (...roles) => ({ role: roles[0], roles });

describe("getAvailableWorkspaces", () => {
  it("offers a SUPERADMIN only the admin console", () => {
    expect(getAvailableWorkspaces(userWith("SUPERADMIN"))).toEqual([
      { id: "console", label: "Admin console", href: "/superadmin" },
    ]);
  });

  it("offers an ADMIN the reduced admin panel", () => {
    expect(getAvailableWorkspaces(userWith("ADMIN"))).toEqual([
      { id: "console", label: "Admin panel", href: "/admin" },
    ]);
  });

  it("offers a SUPERADMIN+TEACHER both workspaces, console first", () => {
    const workspaces = getAvailableWorkspaces(
      userWith("SUPERADMIN", "TEACHER"),
    );
    expect(workspaces.map((w) => w.id)).toEqual(["console", "teacher"]);
    expect(workspaces.map((w) => w.href)).toEqual(["/superadmin", "/teacher"]);
  });

  it("never duplicates the console when both admin roles are held", () => {
    const workspaces = getAvailableWorkspaces(userWith("SUPERADMIN", "ADMIN"));
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0].href).toBe("/superadmin");
  });

  it("offers a TEACHER no console entry", () => {
    const workspaces = getAvailableWorkspaces(userWith("TEACHER"));
    expect(workspaces.map((w) => w.href)).toEqual(["/teacher"]);
    expect(workspaces.some((w) => w.href.startsWith("/superadmin"))).toBe(
      false,
    );
    expect(workspaces.some((w) => w.href.startsWith("/admin"))).toBe(false);
  });

  it("maps the USER trainee surface to the student area", () => {
    expect(getAvailableWorkspaces(userWith("USER"))).toEqual([
      { id: "student", label: "Student area", href: "/account" },
    ]);
  });

  it("returns nothing for an anonymous visitor", () => {
    expect(getAvailableWorkspaces(null)).toEqual([]);
  });
});

describe("getWorkspaceForPath", () => {
  it("resolves each workspace from its route prefix", () => {
    expect(getWorkspaceForPath("/superadmin/users")).toBe("console");
    expect(getWorkspaceForPath("/admin/webhooks")).toBe("console");
    expect(getWorkspaceForPath("/teacher/security")).toBe("teacher");
    expect(getWorkspaceForPath("/account/export")).toBe("student");
  });

  it("returns null outside the workspaces", () => {
    expect(getWorkspaceForPath("/")).toBeNull();
    expect(getWorkspaceForPath("/auth/login")).toBeNull();
    expect(getWorkspaceForPath(null)).toBeNull();
  });
});
