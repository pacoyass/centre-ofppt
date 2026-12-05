import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Phase 2 — `StudentForm`.
 *
 * The form drives a `(prevState, formData)` Server Action through
 * `useActionState` (AGENTS.md Data Flow rule 1). These tests pin the two
 * behaviours that are easy to regress and expensive to notice:
 *
 * 1. `classId` travels as a hidden field, so creating a student always
 *    targets the class the teacher is looking at.
 * 2. No `studentNumber` field exists in either mode — the number is
 *    server-generated and the backend rejects a client-supplied value rather
 *    than ignoring it (BR-2.12 **[C]**).
 */

const { refreshMock, createStudentMock, updateStudentMock } = vi.hoisted(
  () => ({
    refreshMock: vi.fn(),
    createStudentMock: vi.fn(),
    updateStudentMock: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock, push: vi.fn() }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/actions/students", () => ({
  createStudent: createStudentMock,
  updateStudent: updateStudentMock,
}));

import { StudentForm } from "@/components/students/StudentForm";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("StudentForm — create mode", () => {
  it("sends the class as a hidden field", () => {
    const { container } = render(<StudentForm classId="class-1" />);

    const hidden = container.querySelector('input[name="classId"]');

    expect(hidden).not.toBeNull();
    expect(hidden.value).toBe("class-1");
    expect(hidden.type).toBe("hidden");
  });

  it("offers first name, last name and an optional email", () => {
    render(<StudentForm classId="class-1" />);

    expect(screen.getByLabelText(/first name/i)).toBeRequired();
    expect(screen.getByLabelText(/last name/i)).toBeRequired();

    const email = screen.getByLabelText(/email/i);
    expect(email).not.toBeRequired();
    expect(email.type).toBe("email");
  });

  it("never renders a student number field", () => {
    const { container } = render(<StudentForm classId="class-1" />);

    expect(container.querySelector('[name="studentNumber"]')).toBeNull();
    expect(container.querySelector('[name="studentId"]')).toBeNull();
  });

  it("has no notes field before the profile exists", () => {
    const { container } = render(<StudentForm classId="class-1" />);

    expect(container.querySelector('[name="notes"]')).toBeNull();
  });
});

describe("StudentForm — edit mode", () => {
  const record = {
    id: "student-1",
    studentNumber: "STU-00000001",
    firstName: "Yassine",
    lastName: "El Amrani",
    notes: "Needs a seat at the front.",
    email: "yassine@example.com",
  };

  it("carries the student id and the class id as hidden fields", () => {
    const { container } = render(
      <StudentForm mode="edit" classId="class-1" studentRecord={record} />,
    );

    expect(container.querySelector('[name="studentId"]').value).toBe(
      "student-1",
    );
    expect(container.querySelector('[name="classId"]').value).toBe("class-1");
  });

  it("prefills the editable fields", () => {
    render(
      <StudentForm mode="edit" classId="class-1" studentRecord={record} />,
    );

    expect(screen.getByLabelText(/first name/i).value).toBe("Yassine");
    expect(screen.getByLabelText(/last name/i).value).toBe("El Amrani");
    expect(screen.getByLabelText(/notes/i).value).toBe(
      "Needs a seat at the front.",
    );
  });

  it("shows the email read-only, because the PATCH contract rejects it", () => {
    const { container } = render(
      <StudentForm mode="edit" classId="class-1" studentRecord={record} />,
    );

    const email = container.querySelector("#student-email");

    expect(email.readOnly).toBe(true);
    expect(email.disabled).toBe(true);
    // A disabled input is not submitted, so it can never be mistaken for a field
    // the action reads.
    expect(email.name).toBe("");
  });

  it("still refuses a student number field", () => {
    const { container } = render(
      <StudentForm mode="edit" classId="class-1" studentRecord={record} />,
    );

    expect(container.querySelector('[name="studentNumber"]')).toBeNull();
  });
});
