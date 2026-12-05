import { describe, expect, it } from "vitest";
import {
  diffPermissions,
  groupPermissionsByName,
  labelForResource,
  RESOURCE_ORDER,
  resourceOf,
} from "@/lib/auth/permission-domains";

/**
 * Turn 303 — permission presentation helpers.
 *
 * These are pure functions over the `{ id, name, description }` shape the API
 * actually returns. The API exposes no `domain`, so nothing here may classify a
 * permission as academic; grouping is derived only from the `resource` segment
 * of the real permission name.
 */

const P = (id, name, description = "") => ({ id, name, description });

describe("resourceOf", () => {
  it("takes the segment before the first colon", () => {
    expect(resourceOf("users:read")).toBe("users");
    expect(resourceOf("audit-logs:read")).toBe("audit-logs");
    expect(resourceOf("permissions:assign")).toBe("permissions");
  });

  it("returns a bare name unchanged", () => {
    expect(resourceOf("users")).toBe("users");
  });

  it("survives a missing or non-string name", () => {
    expect(resourceOf(undefined)).toBe("");
    expect(resourceOf(null)).toBe("");
    expect(resourceOf(42)).toBe("");
  });

  it("only splits on the first colon", () => {
    expect(resourceOf("a:b:c")).toBe("a");
  });
});

describe("labelForResource", () => {
  it("maps a known resource to its heading", () => {
    expect(labelForResource("users")).toBe("User management");
    expect(labelForResource("audit-logs")).toBe("Audit logs");
    expect(labelForResource("profile")).toBe("Own profile");
  });

  it("falls back to the raw key so a new backend resource still renders", () => {
    expect(labelForResource("webhooks")).toBe("webhooks");
  });
});

describe("groupPermissionsByName", () => {
  it("groups by resource and preserves the input objects", () => {
    const groups = groupPermissionsByName([
      P("1", "users:read", "View accounts"),
      P("2", "users:write", "Edit accounts"),
      P("3", "roles:read", "View roles"),
    ]);

    expect(groups.map((g) => g.resource)).toEqual(["users", "roles"]);
    expect(groups[0].permissions).toHaveLength(2);
    expect(groups[0].permissions[0]).toEqual(
      P("1", "users:read", "View accounts"),
    );
  });

  it("labels each group", () => {
    const groups = groupPermissionsByName([P("1", "users:read")]);
    expect(groups[0].label).toBe("User management");
  });

  it("uses the ratified reading order, not the input order", () => {
    const groups = groupPermissionsByName([
      P("1", "appeals:read"),
      P("2", "settings:read"),
      P("3", "users:read"),
      P("4", "students:read"),
    ]);

    const resources = groups.map((g) => g.resource);
    expect(resources.indexOf("users")).toBeLessThan(
      resources.indexOf("settings"),
    );
    expect(resources.indexOf("settings")).toBeLessThan(
      resources.indexOf("students"),
    );
    expect(resources.indexOf("students")).toBeLessThan(
      resources.indexOf("appeals"),
    );
  });

  it("sorts an unknown resource after every known one", () => {
    const groups = groupPermissionsByName([
      P("1", "webhooks:read"),
      P("2", "appeals:read"),
    ]);
    expect(groups.map((g) => g.resource)).toEqual(["appeals", "webhooks"]);
  });

  it("sorts unknown resources alphabetically among themselves", () => {
    const groups = groupPermissionsByName([
      P("1", "zebra:read"),
      P("2", "alpha:read"),
    ]);
    expect(groups.map((g) => g.resource)).toEqual(["alpha", "zebra"]);
  });

  it("sorts members of a group by full permission name", () => {
    const groups = groupPermissionsByName([
      P("1", "users:write"),
      P("2", "users:delete"),
      P("3", "users:read"),
    ]);
    expect(groups[0].permissions.map((p) => p.name)).toEqual([
      "users:delete",
      "users:read",
      "users:write",
    ]);
  });

  it("returns an empty list for empty or missing input", () => {
    expect(groupPermissionsByName([])).toEqual([]);
    expect(groupPermissionsByName(undefined)).toEqual([]);
    expect(groupPermissionsByName(null)).toEqual([]);
  });

  it("never invents a group for a permission it was not given", () => {
    const groups = groupPermissionsByName([P("1", "users:read")]);
    expect(groups).toHaveLength(1);
  });

  it("exposes a reading order that matches the label keys", () => {
    expect(RESOURCE_ORDER).toContain("users");
    expect(RESOURCE_ORDER).toContain("grading");
    expect(RESOURCE_ORDER[0]).toBe("users");
  });
});

describe("diffPermissions", () => {
  it("reports what a save would grant and revoke", () => {
    expect(diffPermissions(["a", "b"], ["b", "c"])).toEqual({
      granted: ["c"],
      revoked: ["a"],
    });
  });

  it("reports nothing when the selection is unchanged", () => {
    expect(diffPermissions(["a", "b"], ["b", "a"])).toEqual({
      granted: [],
      revoked: [],
    });
  });

  it("reports a pure addition", () => {
    expect(diffPermissions([], ["a"])).toEqual({ granted: ["a"], revoked: [] });
  });

  it("reports a pure removal", () => {
    expect(diffPermissions(["a"], [])).toEqual({ granted: [], revoked: ["a"] });
  });

  it("keeps the granted order of the selection", () => {
    expect(diffPermissions([], ["z", "a", "m"]).granted).toEqual([
      "z",
      "a",
      "m",
    ]);
  });

  it("survives missing input", () => {
    expect(diffPermissions(undefined, undefined)).toEqual({
      granted: [],
      revoked: [],
    });
  });
});
