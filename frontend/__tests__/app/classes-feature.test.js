import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Feature 1 — Classes Management, frontend.
 *
 * DB-free by construction: no network, no backend, no Prisma, no database. The
 * value tests import only `data-access/classes/dto.js` (pure mappers); the rest
 * are source-level rails over the exact files this feature added, proving the
 * mandated `UI → Actions → Data-Access → DAL → DTO` flow is the one that was
 * written.
 */

vi.mock("server-only", () => ({}));

import {
  mapToClassDetailDTO,
  mapToClassDTO,
  mapToClassListDTO,
  mapToRosterEntryDTO,
} from "@/data-access/classes/dto";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..", "..");

/** @param {string} relativePath @returns {string} */
const read = (relativePath) =>
  fs.readFileSync(path.join(FRONTEND_ROOT, relativePath), "utf8");

/**
 * Strips block and line comments before a source-level assertion.
 *
 * These modules document the rules they obey — `class-queries.js` states it has
 * no `"use server"` directive, `classes.js` states it never calls `fetch()` —
 * so scanning raw text would match prose instead of code.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Recursively lists files below `relativeDir`. @returns {string[]} */
function listFiles(relativeDir) {
  const absolute = path.join(FRONTEND_ROOT, relativeDir);
  if (!fs.existsSync(absolute)) return [];

  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = `${relativeDir}/${entry.name}`;
    return entry.isDirectory() ? listFiles(child) : [child];
  });
}

const CLASS_COMPONENTS = listFiles("components/classes");
const CLASS_PAGES = listFiles("app/teacher/classes");

describe("server-only boundary", () => {
  it.each([
    "data-access/classes/dal.js",
    "data-access/classes/dto.js",
  ])("%s declares the server-only import", (relativePath) => {
    expect(read(relativePath)).toMatch(/^import "server-only";/m);
  });

  it("has no component or page importing the data-access layer directly", () => {
    const offenders = [...CLASS_COMPONENTS, ...CLASS_PAGES].filter((file) =>
      /from "@\/data-access\//.test(read(file)),
    );

    expect(offenders).toEqual([]);
  });

  it("has no page or component calling the backend with fetch()", () => {
    const offenders = [...CLASS_COMPONENTS, ...CLASS_PAGES].filter((file) =>
      /\bfetch\(/.test(read(file)),
    );

    expect(offenders).toEqual([]);
  });
});

describe("mapToClassDTO", () => {
  const row = {
    id: "c1",
    name: "SIO 1ère année A",
    code: "SIO-1A",
    description: "",
    status: "ACTIVE",
    studentCount: 32,
    assessmentCount: 4,
    archivedAt: null,
    createdAt: "2026-09-01T08:00:00.000Z",
    updatedAt: "2026-09-02T09:30:00.000Z",
  };

  it("passes the published fields through unchanged", () => {
    const dto = mapToClassDTO(row);
    expect(dto.id).toBe("c1");
    expect(dto.name).toBe("SIO 1ère année A");
    expect(dto.code).toBe("SIO-1A");
    expect(dto.studentCount).toBe(32);
    expect(dto.assessmentCount).toBe(4);
  });

  it("never carries teacherId or nameNormalized even if the backend sent them", () => {
    const dto = mapToClassDTO({
      ...row,
      teacherId: "t1",
      nameNormalized: "sio 1ère année a",
    });

    expect(dto).not.toHaveProperty("teacherId");
    expect(dto).not.toHaveProperty("nameNormalized");
  });

  it("normalizes missing counters to 0 rather than undefined", () => {
    const dto = mapToClassDTO({ id: "c1", name: "A", status: "ACTIVE" });
    expect(dto.studentCount).toBe(0);
    expect(dto.assessmentCount).toBe(0);
  });

  it("treats any non-ARCHIVED status as ACTIVE", () => {
    expect(mapToClassDTO({ id: "c1", status: "ARCHIVED" }).status).toBe(
      "ARCHIVED",
    );
    expect(mapToClassDTO({ id: "c1", status: "ACTIVE" }).status).toBe("ACTIVE");
    expect(mapToClassDTO({ id: "c1" }).status).toBe("ACTIVE");
  });

  it("returns null for an absent record, so a caller cannot render undefined", () => {
    expect(mapToClassDTO(null)).toBeNull();
    expect(mapToClassDTO(undefined)).toBeNull();
    expect(mapToClassDTO({})).toBeNull();
  });
});

describe("mapToClassListDTO", () => {
  it("maps items and keeps the pagination numbers", () => {
    const dto = mapToClassListDTO({
      items: [{ id: "a" }, { id: "b" }],
      total: 45,
      page: 2,
      limit: 20,
      totalPages: 3,
    });

    expect(dto.items).toHaveLength(2);
    expect(dto).toMatchObject({ total: 45, page: 2, limit: 20, totalPages: 3 });
  });

  it("returns an empty page when the payload is missing", () => {
    expect(mapToClassListDTO(null)).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 0,
      totalPages: 0,
    });
  });
});

describe("mapToClassDetailDTO", () => {
  it("adds the roster to the summary and maps each entry", () => {
    const dto = mapToClassDetailDTO({
      class: {
        id: "c1",
        name: "A",
        status: "ACTIVE",
        studentCount: 1,
        roster: [
          {
            enrollmentId: "e1",
            studentProfileId: "sp1",
            studentNumber: "STU-1",
            firstName: "Yassine",
            lastName: "El Amrani",
            enrollmentStatus: "ACTIVE",
            enrolledAt: "2026-09-10T10:00:00.000Z",
            endedAt: null,
          },
        ],
      },
    });

    expect(dto.id).toBe("c1");
    expect(dto.roster).toHaveLength(1);
    expect(dto.roster[0].studentNumber).toBe("STU-1");
  });

  it("returns an empty roster when none was included", () => {
    const dto = mapToClassDetailDTO({ class: { id: "c1", status: "ACTIVE" } });
    expect(dto.roster).toEqual([]);
  });

  it("returns null when the class payload is missing", () => {
    expect(mapToClassDetailDTO(null)).toBeNull();
    expect(mapToClassDetailDTO({})).toBeNull();
  });
});

describe("mapToRosterEntryDTO", () => {
  it("drops an entry with no enrollment id instead of rendering a blank row", () => {
    expect(mapToRosterEntryDTO({})).toBeNull();
    expect(mapToRosterEntryDTO(null)).toBeNull();
  });

  it("replaces absent profile text with an empty string", () => {
    const dto = mapToRosterEntryDTO({ enrollmentId: "e1" });
    expect(dto.studentNumber).toBe("");
    expect(dto.firstName).toBe("");
    expect(dto.enrollmentStatus).toBe("");
  });
});

describe("DAL transport rails", () => {
  const dal = read("data-access/classes/dal.js");

  it("verifies the session inside the module", () => {
    expect(dal).toContain("verifySession()");
  });

  it("fetches a CSRF token and sends it on mutations", () => {
    expect(dal).toContain("getCsrfConfig()");
    expect(dal).toContain('"X-CSRF-Token"');
  });

  it("routes every request through apiRequest rather than raw fetch", () => {
    expect(dal).not.toMatch(/\bfetch\(/);
    expect(dal).toContain("apiRequest(");
  });

  it("maps every response shape through a DTO mapper", () => {
    expect(dal).toContain("mapToClassListDTO(");
    expect(dal).toContain("mapToClassDetailDTO(");
    expect(dal).toContain("mapToClassDTO(");
  });

  it("never issues a DELETE, because BR-1.8 forbids hard deletion", () => {
    expect(dal).not.toContain('"DELETE"');
    expect(dal).not.toMatch(/\bdeleteClassDAL\b/);
  });

  it("keeps the two lifecycle calls pointed at archive and restore", () => {
    expect(dal).toContain("/archive");
    expect(dal).toContain("/restore");
  });

  it("returns a discriminated result so an error is never shown as empty", () => {
    expect(dal).toContain("CLASS_READ_STATE");
    expect(dal).toContain("UNAUTHENTICATED");
    expect(dal).toContain("NOT_FOUND");
    expect(dal).toContain("ERROR");
  });
});

describe("server action rails", () => {
  const actions = read("actions/classes.js");
  const actionCode = stripComments(actions);

  it("is a server-action module", () => {
    expect(actions.startsWith('"use server";')).toBe(true);
  });

  it("delegates to the DAL and never fetches the backend itself", () => {
    expect(actionCode).not.toMatch(/\bfetch\(/);
    expect(actions).toContain("createClassDAL");
    expect(actions).toContain("updateClassDAL");
    expect(actions).toContain("archiveClassDAL");
    expect(actions).toContain("restoreClassDAL");
  });

  it("uses the (prevState, formData) shape for useActionState", () => {
    for (const name of [
      "createClass",
      "updateClass",
      "archiveClass",
      "restoreClass",
    ]) {
      expect(actions).toMatch(
        new RegExp(`export async function ${name}\\(_prevState, formData\\)`),
      );
    }
  });

  it("reads parameters with formData.get and returns a minimal state object", () => {
    expect(actions).toContain("formData.get(key)");
    expect(actions).toContain('readText(formData, "classId")');
    expect(actions).toContain("success: true");
    expect(actions).toContain("success: false");
  });

  it("revalidates the list and the affected class after a mutation", () => {
    expect(actions).toContain("revalidatePath(LIST_PATH)");
    // A regex, not a literal: the assertion must name a template expression
    // without tripping noTemplateCurlyInString.
    expect(actions).toMatch(
      /revalidatePath\(`\$\{LIST_PATH\}\/\$\{classId\}`\)/,
    );
  });

  it("exports exactly the four class mutations, matching the feature's exclusions", () => {
    const exported = [...actionCode.matchAll(/export async function (\w+)/g)]
      .map((match) => match[1])
      .sort();

    // Pinning the exact surface is stronger than a keyword scan: no student,
    // enrolment, import, grading or appeal mutation can exist without failing
    // this assertion.
    expect(exported).toEqual([
      "archiveClass",
      "createClass",
      "restoreClass",
      "updateClass",
    ]);
  });
});

describe("query bridge", () => {
  const queries = read("actions/class-queries.js");

  it('carries no "use server" directive, so Server Components can import it', () => {
    expect(queries).not.toMatch(/^"use server";/m);
  });

  it("delegates to the DAL", () => {
    expect(queries).toContain("getClassesDAL");
    expect(queries).toContain("getClassDAL");
  });
});

describe("UI rails", () => {
  it("drives every class mutation component with useActionState", () => {
    for (const file of ["ClassForm.jsx", "ClassLifecycleForm.jsx"]) {
      const source = read(`components/classes/${file}`);
      expect(source).toContain("useActionState");
      expect(source).toContain("<form");
      expect(source).not.toMatch(/await\s+[a-zA-Z]+Class\(/);
    }
  });

  it("imports mutations from the actions layer only", () => {
    expect(read("components/classes/ClassForm.jsx")).toContain(
      'from "@/actions/classes"',
    );
    expect(read("components/classes/ClassLifecycleForm.jsx")).toContain(
      'from "@/actions/classes"',
    );
  });

  it("gives the archived class no edit form, only a restore path", () => {
    const editPage = read("app/teacher/classes/[classId]/edit/page.jsx");
    expect(editPage).toContain('record.status === "ARCHIVED"');
    expect(editPage).toContain("ClassLifecycleForm");
  });

  it("renders notFound() for a class that is not the caller's", () => {
    expect(read("app/teacher/classes/[classId]/page.jsx")).toContain(
      'if (result.state === "not-found") notFound();',
    );
  });
});

describe("navigation integration", () => {
  const layout = read("app/teacher/layout.jsx");

  it("adds Classes to the teacher workspace navigation", () => {
    expect(layout).toContain('{ label: "Classes", href: "/teacher/classes" }');
  });

  it("keeps the existing Security entry and its guard intact", () => {
    expect(layout).toContain('href: "/teacher/security"');
    expect(layout).toContain("requireRole(user, [ROLES.TEACHER])");
  });

  it("no longer claims that classes are unavailable on the dashboard", () => {
    const dashboard = read("app/teacher/page.jsx");
    expect(dashboard).not.toContain(
      "classes and assessments\n           are not enabled yet",
    );
    expect(dashboard).toContain('href="/teacher/classes"');
  });
});
