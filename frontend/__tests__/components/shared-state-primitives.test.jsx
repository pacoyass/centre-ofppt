import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Slice 9 — the shared state primitives, held to the same bar as the screens.
 *
 * ## Why these files are the ones that were missed
 *
 * Every completed redesign slice removed reduced-opacity ink from **its own
 * directory**. The guards were per-directory too, so the shared layer that all of
 * them consume fell between the slices: `LoadingState` is what all 15
 * `loading.jsx` boundaries render, and `ErrorState` is what all 6 `error.jsx`
 * boundaries render, for all four roles. The screens a user sees when something
 * has already gone wrong were the last place in the product still below AA.
 *
 * ## What is asserted, and why in this shape
 *
 * Rendered assertions on the class list, because the defect *is* the class: a
 * reduced-alpha ink is a contrast regression that no role/name query can see. The
 * numbers behind them (computed from the token values over `--topos-canvas`):
 * `--topos-ink-muted` `#a8a29e` at full strength is 7.6:1, at `/50` it composites
 * to about **2.8:1**, at `/60` about **3.5:1** — both under the 4.5:1 AA floor for
 * body text.
 */

vi.mock("@/actions/auth", () => ({ uploadAvatar: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

import { AvatarUpload } from "@/components/account/AvatarUpload";
import { WorkspaceSwitcher } from "@/components/layout/WorkspaceSwitcher";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/** A reduced-alpha ink: `text-muted-foreground/50`, `topos-ink-muted/40`, … */
const DEGRADED_INK =
  /(muted-foreground|topos-ink(?:-muted|-subtle)?|foreground)\/\d+/;

/** `--destructive` is 3.27:1 on the surface; `--topos-danger` is 4.88:1. */
const AA_FAILING_DANGER = /\btext-destructive(-foreground)?\b/;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("LoadingState — the fallback all 15 boundaries render", () => {
  it("announces itself as a status region", () => {
    render(<LoadingState />);

    // A spinner with no live region tells a screen-reader user nothing at all:
    // the page simply appears to be empty while it waits.
    const status = screen.getByRole("status");
    expect(status).toBeInTheDocument();
    // The label has to be the accessible name, not a decorative sibling.
    expect(status).toHaveTextContent(/loading/i);
  });

  it("ends its default message with an ellipsis character", () => {
    render(<LoadingState />);

    // House rule (and the interface guidelines): `…`, never `...`.
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(screen.getByRole("status").textContent).not.toContain("...");
  });

  it("keeps its message at full token strength", () => {
    const { container } = render(<LoadingState message="Fetching classes…" />);
    const message = screen.getByText("Fetching classes…");

    expect(message.className).not.toMatch(DEGRADED_INK);
    expect(message.className).toMatch(/text-topos-ink-(muted|subtle)/);
    expect(container.innerHTML).not.toMatch(DEGRADED_INK);
  });

  it("does not animate the spinner for a reduced-motion user", () => {
    const { container } = render(<LoadingState />);
    const spinner = container.querySelector(".animate-spin");

    expect(spinner).not.toBeNull();
    // The spin is the only motion on the boundary, so it is the one that has to
    // stop; `motion-reduce:` is the house pattern for that.
    expect(spinner.className).toMatch(/motion-reduce:animate-none/);
  });
});

describe("ErrorState — the boundary all 6 error.jsx files render", () => {
  const ERROR = new Error("Request failed");

  it("announces itself as an alert", () => {
    render(<ErrorState error={ERROR} reset={() => {}} />);

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Something went wrong" }),
    ).toBeInTheDocument();
  });

  it("uses the AA-checked danger ink for the icon", () => {
    const { container } = render(<ErrorState error={ERROR} reset={() => {}} />);

    expect(container.innerHTML).not.toMatch(AA_FAILING_DANGER);
    expect(container.innerHTML).toMatch(/text-topos-danger/);
  });

  it("keeps the detail line at full token strength", () => {
    render(<ErrorState error={ERROR} reset={() => {}} />);

    const detail = screen.getByText("Request failed");
    expect(detail.className).not.toMatch(DEGRADED_INK);
    expect(detail.className).toMatch(/text-topos-ink-(muted|subtle)/);
  });

  it("gives the recovery control a visible focus ring and the shared tokens", () => {
    render(<ErrorState error={ERROR} reset={() => {}} />);
    const retry = screen.getByRole("button", { name: "Try Again" });

    // A box-shadow ring is dropped by forced-colors; an outline is not.
    expect(retry.className).toMatch(/focus-visible:outline-2/);
    expect(retry.className).toMatch(/focus-visible:outline-topos-focus/);
    expect(retry.className).not.toMatch(/\bbg-primary\b/);
    expect(retry.className).toMatch(/bg-topos-brand/);
  });

  it("is a real button that resets", () => {
    const reset = vi.fn();
    render(<ErrorState error={ERROR} reset={reset} />);

    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});

describe("Tabs — the one trigger style every tabbed surface uses", () => {
  function tabTriggers() {
    render(
      <Tabs defaultValue="overview">
        <TabsList variant="line">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    return screen.getAllByRole("tab");
  }

  it("keeps an unselected trigger at full ink, not 60%", () => {
    for (const trigger of tabTriggers()) {
      expect(trigger.className).not.toMatch(DEGRADED_INK);
      expect(trigger.className).not.toMatch(/\btext-foreground\b/);
    }
  });

  it("paints a forced-colors-safe focus ring", () => {
    for (const trigger of tabTriggers()) {
      expect(trigger.className).toMatch(/focus-visible:outline-2/);
      expect(trigger.className).toMatch(/focus-visible:outline-topos-focus/);
      expect(trigger.className).not.toMatch(/focus-visible:outline-none/);
    }
  });

  it("transitions explicit properties, not `all`", () => {
    for (const trigger of tabTriggers()) {
      expect(trigger.className).not.toMatch(/\btransition-all\b/);
    }
  });
});

describe("WorkspaceSwitcher — shared by the student and teacher shells", () => {
  const WORKSPACES = [
    { id: "student", label: "Student space", href: "/account" },
    { id: "teacher", label: "Teacher space", href: "/teacher" },
  ];

  it("keeps every ink at full strength in the menu variant", () => {
    const { container } = render(
      <WorkspaceSwitcher workspaces={WORKSPACES} current="student" />,
    );

    expect(container.innerHTML).not.toMatch(DEGRADED_INK);
    expect(screen.getByText("Switch workspace").className).toMatch(
      /text-topos-ink-subtle/,
    );
  });

  it("keeps every ink at full strength in the rail variant", () => {
    const { container } = render(
      <WorkspaceSwitcher
        workspaces={WORKSPACES}
        current="teacher"
        variant="rail"
      />,
    );

    expect(container.innerHTML).not.toMatch(DEGRADED_INK);
  });

  it("names the rail toggle for a collapsed rail, where the text is hidden", () => {
    render(
      <WorkspaceSwitcher
        workspaces={WORKSPACES}
        current="teacher"
        variant="rail"
        collapsed
      />,
    );
    const toggle = screen.getByRole("button");

    // Collapsed, the visible label is gone, so the title alone is not enough:
    // an accessible name has to survive the collapse.
    expect(toggle).toHaveAccessibleName(/switch workspace/i);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the rail menu and exposes one item per other workspace", () => {
    render(
      <WorkspaceSwitcher
        workspaces={WORKSPACES}
        current="student"
        variant="rail"
      />,
    );
    fireEvent.click(screen.getByRole("button"));

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveAttribute("href", "/teacher");
  });

  it("renders nothing for a single-workspace account", () => {
    const { container } = render(
      <WorkspaceSwitcher
        workspaces={[
          { id: "teacher", label: "Teacher space", href: "/teacher" },
        ]}
        current="teacher"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("AvatarUpload — used by the student, admin and superadmin profile pages", () => {
  it("offers a keyboard-reachable way to change the avatar", () => {
    render(<AvatarUpload currentAvatarUrl={null} userName="Amina Idrissi" />);

    // The defect: the file input was `className="hidden"` (display:none), which
    // removes it from the tab order entirely, and the only affordance was a
    // hover-only overlay. A pointer-only control is not reachable at all.
    const changers = screen.getAllByRole("button", { name: /change avatar/i });
    expect(changers.length).toBeGreaterThan(0);
    expect(changers[0].tagName).toBe("BUTTON");
  });

  it("keeps the file input out of the tab order, so there is one stop not two", () => {
    const { container } = render(
      <AvatarUpload currentAvatarUrl={null} userName="Amina Idrissi" />,
    );
    const input = container.querySelector('input[type="file"]');

    expect(input).not.toBeNull();
    // `sr-only` keeps it functional and perceivable; `tabIndex={-1}` keeps it from
    // duplicating the button's stop.
    expect(input.className).toMatch(/sr-only/);
    expect(input.getAttribute("tabindex")).toBe("-1");
    // Slice 9 also set `aria-hidden="true"` here. The follow-up avatar fix dropped
    // it deliberately: the input is now a named control of the form the user submits,
    // and an `aria-hidden` control cannot carry a label — which the fix was required
    // to give it. It stays out of the tab order, so the single stop is unchanged;
    // `avatar-upload.test.jsx` asserts the label and this keeps the stop count.
    expect(input).not.toHaveAttribute("aria-hidden");
    expect(input).toHaveAccessibleName(/avatar image/i);
  });

  it("renders the monogram at full ink and the surface from tokens", () => {
    const { container } = render(
      <AvatarUpload currentAvatarUrl={null} userName="Amina Idrissi" />,
    );

    expect(container.innerHTML).not.toMatch(DEGRADED_INK);
    expect(container.innerHTML).not.toMatch(AA_FAILING_DANGER);
    expect(container.innerHTML).not.toMatch(/\bbg-muted\b/);
    expect(container.innerHTML).not.toMatch(/\bborder-border\b/);
  });

  it("keeps the hover scrim a literal black, because it is not a themed surface", () => {
    const { container } = render(
      <AvatarUpload currentAvatarUrl={null} userName="Amina Idrissi" />,
    );

    // Deliberately NOT a token: the scrim is drawn over a user-supplied photo and
    // must darken it in both themes so the white camera glyph stays legible. It is
    // a class rather than an inline literal, so the tree-wide colour guard does not
    // see it; this pins the reason it is allowed to stay.
    expect(container.innerHTML).toContain("hover:bg-black/40");
  });
});
