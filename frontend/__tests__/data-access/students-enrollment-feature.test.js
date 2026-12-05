import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Phase 2 — Students and enrollment, frontend.
 *
 * DB-free by construction: no network, no backend, no Prisma, no database. The
 * value tests import only the pure DTO mappers; the rest are source-level rails
 * over the exact files this slice added, proving the mandated
 * `UI → Actions → Data-Access → DAL → DTO` flow is the one that was written.
 */

vi.mock("server-only", () => ({}));

import { mapToEnrollmentDTO } from "@/data-access/enrollments/dto";
import {
  mapToEnrollmentRefDTO,
  mapToStudentCredentialDTO,
  mapToStudentDetailDTO,
  mapToStudentDTO,
  mapToStudentListEntryDTO,
} from "@/data-access/students/dto";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..", "..");

/** @param {string} relativePath @returns {string} */
const read = (relativePath) =>
  fs.readFileSync(path.join(FRONTEND_ROOT, relativePath), "utf8");

/**
 * Strips block and line comments before a source-level assertion: these modules
 * document the rules they obey, so scanning raw text would match prose instead
 * of code.
 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const DAL_FILES = [
  "data-access/students/dal.js",
  "data-access/enrollments/dal.js",
];
const DTO_FILES = [
  "data-access/students/dto.js",
  "data-access/enrollments/dto.js",
];
const ACTION_FILES = ["actions/students.js", "actions/enrollments.js"];
const COMPONENT_FILES = [
  "components/students/StudentForm.jsx",
  "app/teacher/classes/[classId]/EnrollmentStatusForm.jsx",
  "app/teacher/classes/[classId]/EnrollStudentForm.jsx",
];

describe("server-only boundary", () => {
  it.each([
    ...DAL_FILES,
    ...DTO_FILES,
  ])("%s declares the server-only import", (relativePath) => {
    expect(read(relativePath)).toMatch(/^import "server-only";/m);
  });

  it.each(COMPONENT_FILES)("%s never imports the data-access layer", (file) => {
    expect(stripComments(read(file))).not.toMatch(/@\/data-access\//);
  });

  it("the roster page imports components, never the data-access layer", () => {
    const source = stripComments(
      read("app/teacher/classes/[classId]/page.jsx"),
    );

    expect(source).not.toMatch(/@\/data-access\//);
  });
});

describe("thin actions", () => {
  it.each(ACTION_FILES)("%s is a server action file", (relativePath) => {
    expect(read(relativePath)).toMatch(/^"use server";/m);
  });

  it.each(ACTION_FILES)("%s never calls fetch() directly", (relativePath) => {
    const source = stripComments(read(relativePath));

    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  it.each(
    ACTION_FILES,
  )("%s keeps the (prevState, formData) shape", (relativePath) => {
    const source = read(relativePath);

    expect(source).toMatch(/export async function \w+\(_prevState, formData\)/);
  });

  it("student-queries.js carries no use server directive", () => {
    const source = read("actions/student-queries.js");

    expect(source).not.toMatch(/^"use server";/m);
  });

  it("createStudent never reads a student number from the form (BR-2.12)", () => {
    const source = stripComments(read("actions/students.js"));

    expect(source).not.toMatch(/formData\.get\(\s*["']studentNumber["']\s*\)/);
    expect(source).not.toMatch(/studentNumber:/);
  });

  /**
   * Regression rail for a real defect: the form posts `classId` (the name every
   * hidden identifier in this app uses) while the API calls the same value
   * `classGroupId`. When the action read the API's name instead, every create
   * failed with "A class is required" and no test noticed.
   */
  it("createStudent reads the field the form actually posts", () => {
    const source = stripComments(read("actions/students.js"));

    expect(source).toMatch(/readText\(formData, "classId"\)/);
    expect(source).not.toMatch(/readText\(formData, "classGroupId"\)/);
  });

  it("createStudent translates classId into the API's classGroupId", () => {
    const source = stripComments(read("actions/students.js"));

    expect(source).toMatch(/classGroupId: classId/);
  });

  it("StudentForm posts a class field the action reads", () => {
    expect(read("components/students/StudentForm.jsx")).toMatch(
      /name="classId"/,
    );
  });
});

describe("DAL transports", () => {
  it("students DAL talks to /students through the shared mutation helper", () => {
    const source = stripComments(read("data-access/students/dal.js"));

    expect(source).toMatch(/mutateRequest\(STUDENTS_PATH, "POST", input\)/);
    expect(source).toMatch(/STUDENTS_PATH = "\/students"/);
    expect(source).toMatch(/"PATCH"/);
    expect(source).toMatch(/verifySession\(\)/);
  });

  it("enrollments DAL uses the class-scoped create and the id-scoped patch", () => {
    const source = stripComments(read("data-access/enrollments/dal.js"));

    expect(source).toMatch(
      /\/classes\/\$\{encodeURIComponent\(classId\)\}\/enrollments/,
    );
    expect(source).toMatch(
      /\/enrollments\/\$\{encodeURIComponent\(enrollmentId\)\}/,
    );
    expect(source).toMatch(/"PATCH"/);
  });

  it("every mutation re-verifies session and CSRF inside the transport", () => {
    const source = stripComments(read("data-access/request.js"));

    expect(source).toMatch(/verifySession\(\)/);
    expect(source).toMatch(/getCsrfConfig\(\)/);
    expect(source).toMatch(/X-CSRF-Token/);
  });
});

describe("roster is no longer read-only", () => {
  it("the placeholder is gone", () => {
    const source = read("app/teacher/classes/[classId]/page.jsx");

    expect(source).not.toMatch(/not available in this release/);
    expect(source).not.toMatch(/>\s*Read-only\s*</);
  });

  it("renders the three enrollment surfaces", () => {
    const source = read("app/teacher/classes/[classId]/page.jsx");

    expect(source).toMatch(/<StudentForm classId=/);
    expect(source).toMatch(/<EnrollStudentForm classId=/);
    expect(source).toMatch(/<EnrollmentStatusForm/);
  });

  it("passes the class id to the roster so each row can act on it", () => {
    expect(read("app/teacher/classes/[classId]/page.jsx")).toMatch(
      /<RosterTable roster=\{record\.roster\} classId=\{record\.id\} \/>/,
    );
  });

  it("closes enrollment on an archived class (BR-1.6)", () => {
    const source = read("app/teacher/classes/[classId]/page.jsx");

    expect(source).toMatch(
      /<EnrollStudentForm classId=\{record\.id\} disabled=\{archived\} \/>/,
    );
    expect(source).toMatch(/\{archived \? \(/);
  });
});

describe("student DTO", () => {
  it("maps a summary and drops fields the UI has no use for", () => {
    const mapped = mapToStudentDTO({
      id: "s1",
      studentNumber: "STU-1",
      firstName: "Yassine",
      lastName: "El Amrani",
      notes: null,
      email: null,
      userId: "u-1",
      classGroupId: "c-1",
    });

    expect(mapped).toEqual({
      id: "s1",
      studentNumber: "STU-1",
      firstName: "Yassine",
      lastName: "El Amrani",
      notes: "",
      email: null,
      createdAt: null,
      updatedAt: null,
    });
    expect(mapped).not.toHaveProperty("userId");
    expect(mapped).not.toHaveProperty("classGroupId");
  });

  it("returns null for a row with no id, so nothing renders an empty profile", () => {
    expect(mapToStudentDTO({})).toBeNull();
    expect(mapToStudentDTO(null)).toBeNull();
  });

  it("keeps a real email and keeps a placeholder collapsed to null", () => {
    expect(mapToStudentDTO({ id: "s1", email: "a@b.c" }).email).toBe("a@b.c");
    expect(mapToStudentDTO({ id: "s1", email: null }).email).toBeNull();
  });

  it("drops an enrollment status outside the BR-2.3 set", () => {
    expect(
      mapToEnrollmentRefDTO({ id: "e1", status: "SUSPENDED" }).status,
    ).toBe("");
    expect(
      mapToEnrollmentRefDTO({ id: "e1", status: "WITHDRAWN" }).status,
    ).toBe("WITHDRAWN");
  });

  it("counts nothing rather than rendering NaN", () => {
    const mapped = mapToStudentDetailDTO({
      student: { id: "s1", firstName: "A", lastName: "B" },
      enrollments: [],
      summary: {},
    });

    expect(mapped.summary).toEqual({ attempts: 0, openAppeals: 0 });
  });

  it("returns null for a detail payload with no student", () => {
    expect(mapToStudentDetailDTO({ enrollments: [] })).toBeNull();
  });
});

describe("one-time credential DTO", () => {
  it("lifts the credential out of the creation envelope", () => {
    expect(
      mapToStudentCredentialDTO({
        student: { id: "s1", studentNumber: "STU-1" },
        temporaryPassword: "Tmp-abc",
      }),
    ).toEqual({ studentNumber: "STU-1", temporaryPassword: "Tmp-abc" });
  });

  it("returns null when the credential was emailed", () => {
    // The email-delivered case: the backend withholds the plaintext, and `null`
    // is what keeps the handoff dialog from opening for it.
    expect(
      mapToStudentCredentialDTO({
        student: { id: "s1", studentNumber: "STU-1" },
        temporaryPassword: null,
      }),
    ).toBeNull();
  });

  it("returns null rather than an empty object when there is nothing to hand over", () => {
    expect(mapToStudentCredentialDTO(null)).toBeNull();
    expect(mapToStudentCredentialDTO({})).toBeNull();
    expect(mapToStudentCredentialDTO({ temporaryPassword: "" })).toBeNull();
    expect(mapToStudentCredentialDTO({ temporaryPassword: 42 })).toBeNull();
  });

  it("keeps the credential out of every roster and profile shape", () => {
    // BR-3.25a: the credential appears only in the one-time view. The list and
    // detail mappers are what a roster table and a profile page render, so a
    // password or hash must never survive them even if the backend sent one.
    const row = {
      id: "s1",
      studentProfileId: "sp-1",
      studentNumber: "STU-1",
      firstName: "A",
      lastName: "B",
      email: null,
      classes: [],
      temporaryPassword: "Tmp-abc",
      temporaryPasswordHash: "$argon2id$v=19$secret",
    };

    for (const mapped of [
      mapToStudentDTO(row),
      mapToStudentListEntryDTO(row),
      mapToStudentDetailDTO({ student: row, enrollments: [] }),
    ]) {
      expect(mapped).not.toHaveProperty("temporaryPassword");
      expect(mapped).not.toHaveProperty("temporaryPasswordHash");
    }
  });
});

describe("no second path to a credential", () => {
  it("exposes no retrieval function in the actions or the DAL", () => {
    // The approved policy is one-time disclosure, so nothing may offer to look
    // the value up again. This is a name-level rail: a function called
    // `getCredential`/`fetchCredential`/`revealCredential` is the shape such a
    // regression would take.
    for (const file of ["actions/students.js", "data-access/students/dal.js"]) {
      const source = stripComments(read(file));
      expect(source).not.toMatch(/(get|fetch|retrieve|reveal)\w*Credential/i);
    }
  });
});

describe("enrollment DTO", () => {
  it("maps the resource shape returned by create and by status change", () => {
    expect(
      mapToEnrollmentDTO({
        id: "e1",
        studentProfileId: "sp-1",
        classGroupId: "c-1",
        status: "ACTIVE",
        enrolledAt: "2026-01-01T00:00:00.000Z",
        endedAt: null,
        teacherId: "t-1",
      }),
    ).toEqual({
      id: "e1",
      studentProfileId: "sp-1",
      classGroupId: "c-1",
      status: "ACTIVE",
      enrolledAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
    });
  });

  it("drops a status outside the BR-2.3 set instead of passing it through", () => {
    expect(mapToEnrollmentDTO({ id: "e1", status: "SUSPENDED" }).status).toBe(
      "",
    );
  });

  it("returns null when the payload has no id", () => {
    expect(mapToEnrollmentDTO({ status: "ACTIVE" })).toBeNull();
  });
});

describe("data flow", () => {
  it("the UI only reaches the DAL through an action", () => {
    for (const file of COMPONENT_FILES) {
      const source = stripComments(read(file));

      expect(source).toMatch(/@\/actions\/(students|enrollments)/);
    }
  });

  it("mutations keep using useActionState with a real form", () => {
    for (const file of COMPONENT_FILES) {
      const source = read(file);

      expect(source).toMatch(/useActionState\(/);
      expect(source).toMatch(/<form action=\{formAction\}/);
    }
  });
});
