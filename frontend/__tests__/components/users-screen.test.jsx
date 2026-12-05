import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UsersTableClient from "@/app/superadmin/users/UsersTableClient";

vi.mock("@/actions/superadmin", () => ({
  resendVerificationAction: vi.fn(),
  sendMfaReminderAction: vi.fn(),
  updateUserRoleAction: vi.fn(),
  toggleUserStatusAction: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/**
 * The table reads its filters from the URL and writes them back, because the
 * backend applies them. The mock is mutable so a test can render the component
 * as the server would have: with the query string that produced the rows.
 */
const nav = vi.hoisted(() => ({
  push: vi.fn(),
  params: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => nav.params,
}));

const EM_DASH = "\u2014";

const AMINA = "amina@ofppt.ma";
const YOUSSEF = "youssef@ofppt.ma";
const ANON = "anon@ofppt.ma";

const ROLES = [
  { id: "role-admin", name: "ADMIN" },
  { id: "role-teacher", name: "TEACHER" },
];

const USERS = [
  {
    id: "u1",
    name: "Amina Zahiri",
    email: AMINA,
    roleId: "role-admin",
    roleName: "ADMIN",
    isActive: true,
    mfaEnabled: true,
    emailVerified: "2026-01-05T10:00:00.000Z",
    createdAt: "2026-01-04T10:00:00.000Z",
  },
  {
    id: "u2",
    name: "Youssef Bennani",
    email: YOUSSEF,
    roleId: "role-teacher",
    roleName: "TEACHER",
    isActive: false,
    mfaEnabled: false,
    emailVerified: null,
    createdAt: "2026-02-11T10:00:00.000Z",
  },
  {
    id: "u3",
    name: null,
    email: ANON,
    roleId: null,
    roleName: null,
    isActive: true,
    mfaEnabled: false,
    emailVerified: null,
    createdAt: null,
  },
];

/** Rows are keyed by the unique email cell, so assertions never hit siblings. */
function rowFor(email) {
  return screen.getByText(email).closest("tr");
}

/**
 * `pagination` is what the endpoint answered with. `null` is "the count could
 * not be read", which is not the same as zero and not the same as this page.
 */
function renderScreen(
  users = USERS,
  pagination = { total: users.length, pages: 1, page: 1, limit: 50 },
) {
  return render(
    <UsersTableClient
      initialUsers={users}
      pagination={pagination}
      roles={ROLES}
    />,
  );
}

beforeEach(async () => {
  nav.push.mockClear();
  nav.params = new URLSearchParams();
  // The action mocks and the toast mock are module-level objects shared by every
  // render in this file, so a test that only clears `nav` inherits the previous
  // test's calls.
  const { toast } = await import("sonner");
  toast.success.mockClear();
  toast.error.mockClear();
});

describe("Users screen — structure and semantics", () => {
  it("exposes a single h1 through PageHeader", () => {
    renderScreen();
    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent("Users");
  });

  it("reports the platform total the endpoint counted, not the page size", () => {
    // One page of three rows out of a platform of 120 accounts.
    renderScreen(USERS, { total: 120, pages: 3, page: 1, limit: 50 });

    expect(screen.getByText("120 accounts")).toBeInTheDocument();
    // The page holds three; the platform does not.
    expect(screen.queryByText("3 accounts")).not.toBeInTheDocument();
  });

  it("reports a single account in the singular", () => {
    renderScreen([USERS[0]], { total: 1, pages: 1, page: 1, limit: 50 });
    expect(screen.getByText("1 account")).toBeInTheDocument();
  });

  it("says the count is unavailable when the read did not answer", () => {
    // Not "0 accounts": a failed count is not a measured zero.
    renderScreen(USERS, null);

    expect(screen.getByText("Account count unavailable")).toBeInTheDocument();
  });

  it("describes the rows as matching when a filter is active", () => {
    nav.params = new URLSearchParams("mfaEnabled=true");

    renderScreen(USERS, { total: 8, pages: 1, page: 1, limit: 50 });

    // "of" only means something while a filter narrows the set, and then it is
    // rows-on-this-page against accounts-matching-anywhere.
    expect(screen.getByText("3 of 8 matching accounts")).toBeInTheDocument();
  });

  it("gives every column header an explicit scope (§D.8)", () => {
    const { container } = renderScreen();
    const headers = [...container.querySelectorAll("th")];

    expect(headers).toHaveLength(7);
    expect(headers.map((th) => th.getAttribute("scope"))).toEqual(
      Array(7).fill("col"),
    );
    expect(headers.map((th) => th.textContent)).toEqual([
      "User",
      "Role",
      "Status",
      "2FA",
      "Verified",
      "Joined",
      "Actions",
    ]);
  });

  it("renders status through the sanctioned pill, carrying text not colour alone", () => {
    renderScreen();

    const active = within(rowFor(AMINA)).getByText("Active");
    expect(active).toHaveAttribute("data-slot", "status-pill");
    expect(active).toHaveAttribute("data-tone", "success");

    const suspended = within(rowFor(YOUSSEF)).getByText("Suspended");
    expect(suspended).toHaveAttribute("data-tone", "danger");
  });

  it("renders the 2FA capability per row", () => {
    renderScreen();
    expect(within(rowFor(AMINA)).getByText("Enabled")).toBeInTheDocument();
    expect(within(rowFor(YOUSSEF)).getByText("Disabled")).toBeInTheDocument();
  });

  it("states when an address was verified, and which ones never were", () => {
    // The console is the place that answers the question its own "Needs
    // attention" band raises, so the column must carry the fact per account.
    renderScreen();

    const verified = within(rowFor(AMINA)).getByText("Jan 5, 2026");
    expect(verified.tagName).toBe("TIME");
    expect(verified).toHaveAttribute("dateTime", "2026-01-05T10:00:00.000Z");

    expect(within(rowFor(YOUSSEF)).getByText("Unverified")).toBeInTheDocument();
    expect(within(rowFor(ANON)).getByText("Unverified")).toBeInTheDocument();
  });

  it("falls back to an em dash for a user with no name and no date", () => {
    renderScreen();
    expect(within(rowFor(ANON)).getAllByText(EM_DASH)).toHaveLength(2);
  });

  it("shows the plain empty row when there are no users at all", () => {
    renderScreen([]);
    expect(screen.getByText("No users found.")).toBeInTheDocument();
  });

  it("says the filters matched nothing rather than that no users exist", () => {
    nav.params = new URLSearchParams("emailVerified=false");
    renderScreen([], { total: 0, pages: 0, page: 1, limit: 50 });

    expect(
      screen.getByText("No accounts match these filters."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No users found.")).not.toBeInTheDocument();
  });
});

describe("Users screen — filters are server-side", () => {
  it("puts every filter in the URL, where the backend reads it", () => {
    const { container } = renderScreen();
    const filters = [...container.querySelectorAll("select")].slice(0, 4);

    // Four filters: role, status, 2FA and verification. They sit above the
    // table, before the per-row role control.
    expect(filters).toHaveLength(4);

    fireEvent.change(screen.getByLabelText("2FA"), {
      target: { value: "false" },
    });
    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?mfaEnabled=false",
    );

    fireEvent.change(screen.getByLabelText("Verified"), {
      target: { value: "false" },
    });
    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?emailVerified=false",
    );

    fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "SUSPENDED" },
    });
    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?isActive=false",
    );

    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "TEACHER" },
    });
    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?roleName=TEACHER",
    );
  });

  it("drops the page when a filter changes", () => {
    // Page 3 of the old filter is not page 3 of the new one: keeping it would
    // land on an empty page that reads like "no matches".
    nav.params = new URLSearchParams("page=3&mfaEnabled=true");

    renderScreen();
    fireEvent.change(screen.getByLabelText("Verified"), {
      target: { value: "true" },
    });

    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?mfaEnabled=true&emailVerified=true",
    );
  });

  it("clears a filter when it is set back to any", () => {
    nav.params = new URLSearchParams("mfaEnabled=true");

    renderScreen();
    fireEvent.change(screen.getByLabelText("2FA"), {
      target: { value: "ALL" },
    });

    expect(nav.push).toHaveBeenLastCalledWith("/superadmin/users");
  });

  it("shows the filter the rows were actually filtered by", () => {
    nav.params = new URLSearchParams("roleName=TEACHER&isActive=false");

    renderScreen();

    // Read from the URL, not from local state: the control must never show a
    // selection the server has not answered.
    expect(screen.getByLabelText("Role")).toHaveValue("TEACHER");
    expect(screen.getByLabelText("Status")).toHaveValue("SUSPENDED");
  });

  it("offers the platform's roles, not only the roles on this page", () => {
    // The page holds one ADMIN and one TEACHER row; the roles read defines the
    // options, so a role absent from this page is still offered.
    renderScreen([USERS[0]], { total: 1, pages: 1, page: 1, limit: 50 });

    const roleFilter = screen.getByLabelText("Role");
    expect(
      within(roleFilter).getByRole("option", { name: "TEACHER" }),
    ).toBeInTheDocument();
  });

  it("submits the search to the server instead of filtering the page", () => {
    renderScreen();
    const box = screen.getByLabelText("Search users");

    fireEvent.change(box, { target: { value: "  youssef  " } });
    fireEvent.submit(box.closest("form"));

    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?search=youssef",
    );
  });

  it("does not filter the rows it was given", () => {
    // Searching is a round trip now. The component renders what the server
    // sent, so typing must not remove a row the server matched.
    renderScreen();
    fireEvent.change(screen.getByLabelText("Search users"), {
      target: { value: "youssef" },
    });

    expect(screen.getByText("Amina Zahiri")).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it("pages through the whole set, keeping the filters", () => {
    nav.params = new URLSearchParams("mfaEnabled=true");

    renderScreen(USERS, { total: 120, pages: 3, page: 1, limit: 50 });

    expect(screen.getByText(/Page/)).toHaveTextContent("Page 1 of 3");

    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(nav.push).toHaveBeenLastCalledWith(
      "/superadmin/users?mfaEnabled=true&page=2",
    );
  });

  it("hides the pager when one page holds everything", () => {
    renderScreen(USERS, { total: 3, pages: 1, page: 1, limit: 50 });
    expect(
      screen.queryByRole("button", { name: /Next/ }),
    ).not.toBeInTheDocument();
  });
});

describe("Users screen — preserved mutation contracts", () => {
  it("keeps a submittable roleId control carrying the user's current role", () => {
    renderScreen();

    // Scoped to the row: the filter comboboxes sit above the table, so a bare
    // index into getAllByRole would be positional and brittle.
    const roleSelect = within(rowFor(AMINA)).getByRole("combobox");
    expect(roleSelect.name).toBe("roleId");
    expect(roleSelect.value).toBe("role-admin");

    // A user with no role must not preselect anything.
    expect(within(rowFor(ANON)).getByRole("combobox").value).toBe("");

    const form = roleSelect.closest("form");
    expect(form.querySelector('input[name="userId"]').value).toBe("u1");
    // The server action reads formData.get("roleId"); the option set must come
    // from the roles prop.
    expect(
      within(roleSelect).getByRole("option", { name: "ADMIN" }),
    ).toBeInTheDocument();
    expect(
      within(roleSelect).getByRole("option", { name: "TEACHER" }),
    ).toBeInTheDocument();
  });

  it("adds four filter comboboxes without replacing the per-row controls", () => {
    renderScreen();
    const combos = screen.getAllByRole("combobox");

    // Four filters, then exactly one role control per row.
    expect(combos).toHaveLength(4 + USERS.length);
    expect(combos[0].name).toBe("");
    expect(combos.slice(0, 4).map((combo) => combo.value)).toEqual([
      "ALL",
      "ALL",
      "ALL",
      "ALL",
    ]);
  });

  it("keeps the status toggle submitting userId plus the negated isActive", () => {
    renderScreen();

    const suspendForm = within(rowFor(AMINA))
      .getByRole("button", { name: "Suspend" })
      .closest("form");
    expect(suspendForm.querySelector('input[name="userId"]').value).toBe("u1");
    expect(suspendForm.querySelector('input[name="isActive"]').value).toBe(
      "false",
    );

    const activateForm = within(rowFor(YOUSSEF))
      .getByRole("button", { name: "Activate" })
      .closest("form");
    expect(activateForm.querySelector('input[name="userId"]').value).toBe("u2");
    expect(activateForm.querySelector('input[name="isActive"]').value).toBe(
      "true",
    );
  });

  it("labels each toggle from its own user's state and uses a sanctioned variant", () => {
    renderScreen();

    expect(screen.getAllByRole("button", { name: "Suspend" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Activate" })).toHaveLength(1);

    expect(
      within(rowFor(AMINA)).getByRole("button", { name: "Suspend" }),
    ).toHaveAttribute("data-variant", "destructive");
    expect(
      within(rowFor(YOUSSEF)).getByRole("button", { name: "Activate" }),
    ).toHaveAttribute("data-variant", "default");
  });
});

/**
 * The two administrative reminders, offered per row.
 *
 * The three fixtures cover the three cases exactly:
 *
 *   AMINA   verified, 2FA already on   -> neither button
 *   YOUSSEF suspended                  -> neither button
 *   ANON    active, no 2FA, unverified -> both buttons
 *
 * The backend refuses a reminder for an account that does not need one (`409`),
 * so the rule asserted here is "do not offer a button that can only fail". The
 * 24-hour cooldown is deliberately absent from that rule and is asserted absent:
 * it lives in the audit trail, is not part of this payload, and a button its
 * refusal is a `429` message the operator can read.
 */
describe("Users screen — administrative reminders", () => {
  const RESEND = /Resend the verification email/;
  const REMIND = /Send a two-factor reminder/;

  it("offers both reminders on the one row that needs them", () => {
    renderScreen();

    const row = within(rowFor(ANON));
    expect(row.getByRole("button", { name: RESEND })).toBeInTheDocument();
    expect(row.getByRole("button", { name: REMIND })).toBeInTheDocument();
  });

  it("hides both when the address is verified and 2FA is already on", () => {
    renderScreen();

    const row = within(rowFor(AMINA));
    expect(row.queryByRole("button", { name: RESEND })).toBeNull();
    expect(row.queryByRole("button", { name: REMIND })).toBeNull();
  });

  it("hides both on a suspended account, whatever else is true of it", () => {
    renderScreen();

    // YOUSSEF is both unverified and without 2FA, so only the suspension can be
    // what suppresses the buttons.
    const row = within(rowFor(YOUSSEF));
    expect(row.queryByRole("button", { name: RESEND })).toBeNull();
    expect(row.queryByRole("button", { name: REMIND })).toBeNull();
  });

  it("offers each reminder at most once per row", () => {
    renderScreen();

    expect(screen.getAllByRole("button", { name: RESEND })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: REMIND })).toHaveLength(1);
  });

  it("names its own row's account, so a screen reader can tell the buttons apart", () => {
    renderScreen();

    expect(
      within(rowFor(ANON)).getByRole("button", {
        name: `Resend the verification email to ${ANON}`,
      }),
    ).toBeInTheDocument();
    expect(
      within(rowFor(ANON)).getByRole("button", {
        name: `Send a two-factor reminder to ${ANON}`,
      }),
    ).toBeInTheDocument();
  });

  it("submits the user id, and only that, for each reminder", () => {
    renderScreen();

    const row = within(rowFor(ANON));
    const resendForm = row
      .getByRole("button", { name: RESEND })
      .closest("form");
    expect(resendForm.querySelector('input[name="userId"]').value).toBe("u3");
    // No `isActive`, no `roleId`: a reminder carries no state of its own.
    expect(resendForm.querySelectorAll("input")).toHaveLength(1);

    const remindForm = row
      .getByRole("button", { name: REMIND })
      .closest("form");
    expect(remindForm.querySelector('input[name="userId"]').value).toBe("u3");
    expect(remindForm.querySelectorAll("input")).toHaveLength(1);
  });

  it("leaves the suspend control on the same row intact", () => {
    renderScreen();

    // The reminders were added beside the existing action, not instead of it.
    expect(
      within(rowFor(ANON)).getByRole("button", { name: "Suspend" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Suspend" })).toHaveLength(2);
  });

  it("uses the outline variant, so the reminder never reads as destructive", () => {
    renderScreen();

    const row = within(rowFor(ANON));
    expect(row.getByRole("button", { name: RESEND })).toHaveAttribute(
      "data-variant",
      "outline",
    );
    expect(row.getByRole("button", { name: REMIND })).toHaveAttribute(
      "data-variant",
      "outline",
    );
  });

  it("disables the button and shows progress while the reminder is in flight", async () => {
    // A reminder is an email; a second click would be a second one. The button
    // is disabled and labelled while the action is pending.
    const { resendVerificationAction } = await import("@/actions/superadmin");
    let release;
    resendVerificationAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );

    renderScreen();
    const row = within(rowFor(ANON));
    const button = row.getByRole("button", { name: RESEND });

    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() => expect(button).toBeDisabled());
    // The visible label is replaced by a spinner with screen-reader text, so the
    // control still says what it is doing.
    expect(
      within(button).getByText("Queueing the email..."),
    ).toBeInTheDocument();

    release({ success: true, message: "queued" });

    // And the row recovers once the action settles.
    await waitFor(() => expect(button).toBeEnabled());
  });

  it("reports the backend's refusal through a toast, not an invented message", async () => {
    const { resendVerificationAction } = await import("@/actions/superadmin");
    const { toast } = await import("sonner");
    resendVerificationAction.mockResolvedValue({
      success: false,
      status: 429,
      message:
        "That account was already sent this reminder in the last 24 hours.",
    });

    renderScreen();
    fireEvent.click(within(rowFor(ANON)).getByRole("button", { name: RESEND }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "That account was already sent this reminder in the last 24 hours.",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reports success with the backend's own wording", async () => {
    const { sendMfaReminderAction } = await import("@/actions/superadmin");
    const { toast } = await import("sonner");
    sendMfaReminderAction.mockResolvedValue({
      success: true,
      message: "Two-factor reminder queued for delivery.",
    });

    renderScreen();
    fireEvent.click(within(rowFor(ANON)).getByRole("button", { name: REMIND }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Two-factor reminder queued for delivery.",
      ),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});
