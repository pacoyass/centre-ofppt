import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/actions/auth-queries", () => ({ getSession: vi.fn() }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { getSession } from "@/actions/auth-queries";
import Home from "@/app/page";

async function renderHome(session = null) {
  getSession.mockResolvedValue(session);
  const page = await Home();
  return render(page);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("homepage — identity", () => {
  it("carries the TOPOS wordmark and no legacy starter branding", async () => {
    await renderHome();

    expect(screen.getAllByLabelText("TOPOS — home").length).toBeGreaterThan(0);
    expect(screen.queryByText(/AuthSystem/)).toBeNull();
    expect(screen.queryByText(/Auth System/)).toBeNull();
    expect(screen.queryByText(/Inc\./)).toBeNull();
  });

  it("has one accessible level-1 heading with real text", async () => {
    await renderHome();

    const headings = screen.getAllByRole("heading", { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent(
      "The place where networks are taught.",
    );
    expect(headings[0].textContent?.trim().length).toBeGreaterThan(20);
  });
});

describe("homepage — truth in content", () => {
  it("contains no invented statistics, demos or certifications", async () => {
    const { container } = await renderHome();
    const text = container.textContent ?? "";

    for (const forbidden of [
      "99.9%",
      "2.5M",
      "<1ms",
      "View Demo",
      "SOC 2",
      "ISO 27001",
      "tamper-proof",
      "immutable",
      "hardware enclave",
      "enterprise",
      "pricing",
      "free trial",
    ]) {
      expect(text.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
  });

  it("describes the academic surfaces as available, because they are", async () => {
    // This test used to assert the opposite: that classes, grades and appeals
    // were "planned, not available yet". That sentence was true when written and
    // is false now — classes, assessments, publication, appeals and the teacher
    // dashboard all shipped — so the guard inverts with the product rather than
    // being deleted. Leaving the old claim up would make the homepage the least
    // accurate page in the app.
    const { container } = await renderHome();
    const text = container.textContent ?? "";

    expect(text).not.toMatch(/planned, not available yet/i);
    expect(text).not.toMatch(/not part of the platform yet/i);

    // And it says the real things, not a vague "coming soon".
    expect(text).toMatch(/assessments/i);
    expect(text).toMatch(/appeals/i);
    expect(text).toMatch(/classes/i);
  });

  it("states the capabilities it can actually back", async () => {
    await renderHome();

    // Teaching side
    expect(screen.getByText("Classes and rosters")).toBeInTheDocument();
    expect(screen.getByText("Assessment authoring")).toBeInTheDocument();
    expect(screen.getByText("Results and appeals")).toBeInTheDocument();
    // Student side
    expect(
      screen.getByText("Assessments on a server clock"),
    ).toBeInTheDocument();
    expect(screen.getByText("Only what was published")).toBeInTheDocument();
    // Access layer — the identity capabilities that already existed
    expect(screen.getByText("Accounts and roles")).toBeInTheDocument();
    expect(screen.getByText("Passkeys and two-factor")).toBeInTheDocument();
    expect(screen.getByText("Audit and activity logs")).toBeInTheDocument();
    expect(screen.getAllByText(/PASETO v4/).length).toBeGreaterThan(0);
  });
});

describe("homepage — calls to action", () => {
  it("offers only the real login route and no public signup", async () => {
    const { container } = await renderHome();

    const mainLinks = within(screen.getByRole("main")).getAllByRole("link");
    const headerLinks = within(screen.getByRole("banner")).getAllByRole("link");
    const footerLinks = within(screen.getByRole("contentinfo")).getAllByRole(
      "link",
    );
    const allLinks = [...mainLinks, ...headerLinks, ...footerLinks];

    expect(allLinks.some((l) => l.getAttribute("href") === "/auth/login")).toBe(
      true,
    );
    for (const link of allLinks) {
      expect(link.getAttribute("href")).not.toBe("/auth/signup");
    }

    const text = (container.textContent ?? "").toLowerCase();
    for (const phrase of [
      "create account",
      "create one",
      "sign up",
      "signup",
      "register",
      "inscription",
      "créer un compte",
    ]) {
      expect(text).not.toContain(phrase);
    }
  });

  it("sends a signed-in teacher to the teacher workspace", async () => {
    await renderHome({ isAuth: true, role: "TEACHER" });

    const workspace = screen.getAllByRole("link", {
      name: "Open workspace",
    })[0];
    expect(workspace).toHaveAttribute("href", "/teacher");
  });

  it("sends a signed-in student to the account workspace", async () => {
    await renderHome({ isAuth: true, role: "USER" });

    const workspace = screen.getAllByRole("link", {
      name: "Open workspace",
    })[0];
    expect(workspace).toHaveAttribute("href", "/account");
  });
});

describe("homepage — the two doors", () => {
  it("routes each population to its own sign-in, and to real destinations", async () => {
    const { container } = await renderHome();
    const who = container.querySelector("#who");
    expect(who).not.toBeNull();

    const hrefs = [...who.querySelectorAll("a")].map((a) =>
      a.getAttribute("href"),
    );

    // The two doors are the only place on the page that distinguishes the
    // populations, so the differentiation is pinned here.
    expect(hrefs).toContain("/auth/login?space=teacher");
    expect(hrefs).toContain("/auth/login?space=student");

    // The index pages each side actually lands on.
    expect(hrefs).toContain("/teacher/classes");
    expect(hrefs).toContain("/teacher/assessments");
    expect(hrefs).toContain("/teacher/appeals");
    expect(hrefs).toContain("/account/assessments");

    for (const href of hrefs) {
      expect(href?.startsWith("/")).toBe(true);
    }
  });

  it("renders no stray punctuation in the two-doors section", async () => {
    // A misplaced edit left a literal ";" text node inside both panels. It was
    // invisible to Biome and to every other test, and shipped into a rendered
    // screenshot before being spotted by eye. The section's copy uses em dashes,
    // middots and parentheses but never a semicolon, so the guard is exact.
    const { container } = await renderHome();
    const who = container.querySelector("#who");

    expect(who.textContent).not.toContain(";");

    // And no visible text node is punctuation-only. Decorative separators are
    // marked aria-hidden, so they are excluded rather than allowed for by name.
    const walker = document.createTreeWalker(who, NodeFilter.SHOW_TEXT);
    const stray = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement?.closest('[aria-hidden="true"]')) continue;
      const text = node.textContent.trim();
      if (text.length > 0 && /^[^\p{L}\p{N}]+$/u.test(text)) {
        stray.push(text);
      }
    }
    expect(stray).toEqual([]);
  });
});

describe("homepage — footer", () => {
  it("links only to pages that exist", async () => {
    await renderHome();

    const footer = screen.getByRole("contentinfo");
    const hrefs = within(footer)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

    expect(hrefs).toContain("/privacy");
    expect(hrefs).toContain("/terms");
    expect(hrefs).toContain("/threat-model");
    for (const href of hrefs) {
      expect(href?.startsWith("#") || href?.startsWith("/")).toBe(true);
    }
  });
});
