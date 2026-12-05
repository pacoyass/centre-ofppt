import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  mapToAdminRoleDTO,
  mapToAdminUserDTO,
  mapToAdminUserPageDTO,
} from "@/data-access/admin/dto";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..", "..");

/** @param {string} relativePath @returns {string} */
const read = (relativePath) =>
  fs.readFileSync(path.join(FRONTEND_ROOT, relativePath), "utf8");

/**
 * Strips block and line comments before a source-level assertion.
 *
 * These modules document the rules they obey — the DAL states that its stats
 * reader still uses a raw `fetch`, `updateAdminMemberDAL` explains why an email
 * is not forwarded — so scanning raw text would match prose instead of code.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/**
 * Collapses all whitespace to single spaces.
 *
 * Used for the source rails that assert on a statement rather than on a single
 * identifier: the formatter is free to break a `return { ... }` across lines,
 * and that must not decide whether a rail passes.
 */
const collapse = (source) => source.replace(/\s+/g, " ");

/**
 * Phase 2c — the admin team surface.
 *
 * Two things are checked here and nowhere else:
 *
 * 1. The mapper is an ALLOW-LIST. `AdminService.toSafeUser` removes only
 *    `password` and `mfaSecret` and spreads the remaining `users` columns, so
 *    the raw payload still carries a student credential hash, email
 *    preferences, a phone number and device identifiers. If this suite passes
 *    while the mapper grows a spread, a hash reaches an administrator's
 *    browser.
 * 2. The transports stay inside `@/data-access/` and re-verify the session and
 *    CSRF token, and the actions never call the backend themselves.
 */

const ADMIN_USER_PAYLOAD = {
  id: "user-1",
  name: "Salma Bennani",
  email: "salma@example.com",
  phone: "+212600000000",
  password: "$argon2id$secret",
  temporaryPasswordHash: "$argon2id$temporary",
  mfaSecret: "JBSWY3DPEHPK3PXP",
  mfaEnabled: true,
  mfaRecoveryPending: true,
  emailVerified: "2026-01-02T00:00:00.000Z",
  emailPreferences: { product: true },
  failedLoginAttempts: 3,
  lockUntil: "2026-01-03T00:00:00.000Z",
  isActive: true,
  deviceTrackingEnabled: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-04T00:00:00.000Z",
  deletedAt: null,
  role: "ADMIN",
  roleId: "role-admin",
  roles: ["ADMIN", "TEACHER"],
  roleIds: ["role-admin", "role-teacher"],
  permissions: ["users:read", "users:write"],
  isPlatformBanned: false,
  lastIp: "203.0.113.7",
  fingerprint: "fp-abc123",
};

describe("admin user DTO — allow-list", () => {
  it("keeps exactly the fields the table renders", () => {
    const dto = mapToAdminUserDTO(ADMIN_USER_PAYLOAD);

    expect(dto).toEqual({
      id: "user-1",
      name: "Salma Bennani",
      email: "salma@example.com",
      isActive: true,
      roles: [
        { id: "role-admin", name: "ADMIN" },
        { id: "role-teacher", name: "TEACHER" },
      ],
      role: "ADMIN",
      emailVerified: true,
      mfaEnabled: true,
      isPlatformBanned: false,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  });

  /**
   * The security rail. Each of these arrives in the real response because
   * `toSafeUser` is a deny-list; none of them may reach a component.
   */
  it.each([
    "password",
    "mfaSecret",
    "temporaryPasswordHash",
    "mfaRecoveryPending",
    "emailPreferences",
    "phone",
    "failedLoginAttempts",
    "lockUntil",
    "deletedAt",
    "updatedAt",
    "deviceTrackingEnabled",
    "lastIp",
    "fingerprint",
    "permissions",
    "roleIds",
  ])("drops %s", (field) => {
    const dto = mapToAdminUserDTO(ADMIN_USER_PAYLOAD);

    expect(dto).not.toHaveProperty(field);

    // A string value must not survive anywhere in the output, not even nested.
    // Booleans are skipped on purpose: `true` legitimately appears as
    // `isActive`, `mfaEnabled` and `emailVerified`, so testing for it would be
    // a false positive rather than a leak.
    const value = ADMIN_USER_PAYLOAD[field];
    if (typeof value === "string") {
      expect(JSON.stringify(dto)).not.toContain(value);
    }
  });

  it("never lets a credential hash reach the serialized output", () => {
    const serialized = JSON.stringify(mapToAdminUserDTO(ADMIN_USER_PAYLOAD));

    expect(serialized).not.toContain("argon2id");
    expect(serialized).not.toContain("JBSWY3DPEHPK3PXP");
    expect(serialized).not.toContain("203.0.113.7");
    expect(serialized).not.toContain("fp-abc123");
  });

  it("returns null for a payload without an id", () => {
    expect(mapToAdminUserDTO(null)).toBeNull();
    expect(mapToAdminUserDTO({})).toBeNull();
    expect(mapToAdminUserDTO({ name: "no id" })).toBeNull();
  });

  it("pairs each role name with its own id", () => {
    const dto = mapToAdminUserDTO(ADMIN_USER_PAYLOAD);

    expect(dto.roles.map((role) => role.id)).toEqual([
      "role-admin",
      "role-teacher",
    ]);
  });

  /**
   * `roleIds` is filtered server-side, so a removal can desynchronise the two
   * arrays. Pairing across a gap would revoke the wrong role, so the ids are
   * withheld instead.
   */
  it("withholds role ids when the two lists have different lengths", () => {
    const dto = mapToAdminUserDTO({
      ...ADMIN_USER_PAYLOAD,
      roles: ["ADMIN", "TEACHER"],
      roleIds: ["role-admin"],
    });

    expect(dto.roles).toEqual([
      { id: "", name: "ADMIN" },
      { id: "", name: "TEACHER" },
    ]);
  });

  it("copes with a user that holds no role", () => {
    const dto = mapToAdminUserDTO({
      id: "user-2",
      email: "solo@example.com",
      roles: [],
      roleIds: [],
    });

    expect(dto.roles).toEqual([]);
    expect(dto.name).toBeNull();
  });

  it("tolerates a payload with no roles array at all", () => {
    const dto = mapToAdminUserDTO({ id: "user-3", email: "x@example.com" });

    expect(dto.roles).toEqual([]);
    expect(dto.isActive).toBe(false);
    expect(dto.mfaEnabled).toBe(false);
  });
});

describe("admin user page DTO", () => {
  it("renames the backend's pages count and maps every row", () => {
    const page = mapToAdminUserPageDTO({
      users: [ADMIN_USER_PAYLOAD],
      pagination: { total: 41, pages: 3, page: 2, limit: 20 },
    });

    expect(page.total).toBe(41);
    expect(page.page).toBe(2);
    expect(page.limit).toBe(20);
    expect(page.totalPages).toBe(3);
    expect(page.users).toHaveLength(1);
    expect(page.users[0].id).toBe("user-1");
  });

  it("falls back to a safe empty page", () => {
    expect(mapToAdminUserPageDTO(undefined)).toEqual({
      users: [],
      total: 0,
      page: 1,
      limit: 0,
      totalPages: 0,
    });
  });
});

describe("admin role DTO", () => {
  it("keeps the label fields and drops the permission tree", () => {
    const dto = mapToAdminRoleDTO({
      id: "role-admin",
      name: "ADMIN",
      description: "Institution administrator",
      isSystem: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      permissions: [{ id: "perm-1", permission: { name: "users:read" } }],
      assignments: [{ userId: "user-1" }],
      invitations: [],
    });

    expect(dto).toEqual({
      id: "role-admin",
      name: "ADMIN",
      description: "Institution administrator",
      isSystem: true,
    });
    expect(dto).not.toHaveProperty("permissions");
    expect(dto).not.toHaveProperty("assignments");
    expect(dto).not.toHaveProperty("invitations");
  });

  it("returns null without an id", () => {
    expect(mapToAdminRoleDTO(null)).toBeNull();
    expect(mapToAdminRoleDTO({ name: "ADMIN" })).toBeNull();
  });
});

describe("admin DAL boundary", () => {
  it("declares server-only on both modules", () => {
    expect(read("data-access/admin/dal.js")).toMatch(/^import "server-only";/m);
    expect(read("data-access/admin/dto.js")).toMatch(/^import "server-only";/m);
  });

  it("adds no raw fetch() beside the pre-existing stats reader", () => {
    const source = stripComments(read("data-access/admin/dal.js"));
    const calls = source.match(/\bfetch\s*\(/g) ?? [];

    // Exactly one: `getAdminStatsDAL`, which predates the shared transport and
    // is left untouched on purpose. A second call means a new endpoint bypassed
    // `apiRequest` / `mutateRequest` and therefore the CSRF handshake.
    expect(calls).toHaveLength(1);
  });

  it("sends every write through the CSRF-aware transport", () => {
    const source = stripComments(read("data-access/admin/dal.js"));

    expect(source).toMatch(/export async function assignAdminUserRoleDAL/);
    expect(source).toMatch(/export async function removeAdminUserRoleDAL/);
    expect(source).toMatch(/export async function updateAdminMemberDAL/);
    expect(source).toMatch(/export async function revokeAdminAccessDAL/);

    // assign + remove + update + revoke
    const mutations = source.match(/mutateRequest\(/g) ?? [];
    expect(mutations).toHaveLength(4);
  });

  it("sends every read through the shared client", () => {
    const source = stripComments(read("data-access/admin/dal.js"));

    expect(source).toMatch(/apiRequest\(/);
    expect(source).toMatch(/ADMIN_USERS_PATH = "\/admin\/users"/);
    expect(source).toMatch(/ADMIN_ROLES_PATH = "\/admin\/roles"/);
  });

  it("uses the endpoints the backend actually exposes", () => {
    const source = stripComments(read("data-access/admin/dal.js"));

    expect(source).toMatch(
      /`\$\{ADMIN_USERS_PATH\}\/\$\{encodeURIComponent\(userId\)\}\/roles`/,
    );
    expect(source).toMatch(/\/roles\/\$\{encodeURIComponent\(roleId\)\}/);
    expect(source).toContain('"POST"');
    expect(source).toContain('"PATCH"');
    expect(source).toContain('"DELETE"');
  });

  it("never forwards an email through the member update", () => {
    const source = stripComments(read("data-access/admin/dal.js"));

    // The PATCH schema accepts an email, but this endpoint sends no
    // verification mail, so an address change here would move an account to an
    // unverified identity with no confirmation step.
    expect(source).not.toMatch(/body\.email/);
    expect(source).toMatch(/body\.name/);
    expect(source).toMatch(/body\.isActive/);
  });

  it("describes revoking access as a role reset, not a deletion", () => {
    const source = stripComments(read("data-access/admin/dal.js"));

    expect(source).toMatch(/keeps its USER role/);
    expect(source).toMatch(/nothing was deleted/i);
  });
});

describe("admin actions", () => {
  const ACTIONS = "actions/admin-users.js";

  it("is a server-action module with no direct fetch", () => {
    const source = stripComments(read(ACTIONS));

    expect(source).toMatch(/^"use server";/m);
    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  it.each([
    "assignRole",
    "removeRole",
    "updateMember",
    "revokeAccess",
  ])("%s keeps the (prevState, formData) shape", (name) => {
    const source = read(ACTIONS);

    expect(source).toMatch(
      new RegExp(`export async function ${name}\\(_prevState, formData\\)`),
    );
  });

  it("returns only success and message to the caller", () => {
    const source = collapse(stripComments(read(ACTIONS)));

    // Data Security rule 5: an action never hands a record back to the client.
    expect(source).toMatch(
      /return \{ success: result\.success, message: result\.message \};/,
    );
    expect(source).not.toMatch(/return result\.data/);
  });

  it("revalidates the list after a successful write", () => {
    const source = read(ACTIONS);

    expect(source).toMatch(/revalidatePath\(USERS_PATH\)/);
  });

  it("keeps the read helpers out of the action surface", () => {
    const source = read("actions/admin-user-queries.js");

    expect(source).not.toMatch(/^"use server";/m);
    expect(source).toMatch(/export async function fetchAdminUsers/);
    expect(source).toMatch(/export async function fetchAdminRoles/);
  });
});

describe("admin pages stay inside the data-flow boundary", () => {
  it.each([
    "app/admin/users/page.jsx",
    "app/admin/roles/page.jsx",
  ])("%s never imports the data-access layer", (relativePath) => {
    expect(read(relativePath)).not.toMatch(/@\/data-access\//);
  });

  it.each([
    "app/admin/users/page.jsx",
    "app/admin/roles/page.jsx",
  ])("%s gates on the ADMIN role set", (relativePath) => {
    expect(read(relativePath)).toMatch(
      /requireRole\(user, \[ROLES\.ADMIN, ROLES\.SUPERADMIN\]\)/,
    );
  });

  it("offers no role-definition editing, because no admin endpoint exists", () => {
    // The raw source, not the stripped one: the limitation is stated in copy the
    // operator reads, and stripping comments is what removes it.
    const source = read("app/admin/roles/page.jsx");

    expect(source).not.toMatch(/createRole|deleteRole|updateRole/);
    expect(source).not.toMatch(
      /assignRole|removeRole|revokeAccess|updateMember/,
    );
    expect(source).toMatch(/it does not edit them/);
  });

  it("hides SUPERADMIN and TEACHER from a non-superadmin", () => {
    const source = stripComments(read("app/admin/users/page.jsx"));

    expect(source).toMatch(
      /PRIVILEGED_ROLES = new Set\(\["SUPERADMIN", "TEACHER"\]\)/,
    );
    expect(source).toMatch(/!PRIVILEGED_ROLES\.has\(role\.name\)/);
    // A target that already holds SUPERADMIN is untouchable for an ADMIN.
    expect(source).toMatch(/heldNames\.has\(ROLES\.SUPERADMIN\)/);
  });
});
