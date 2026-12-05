import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AttentionBand } from "@/components/superadmin/attention-band";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }) => (
    <a href={typeof href === "string" ? href : "#"} {...rest}>
      {children}
    </a>
  ),
}));

/**
 * The band is the first thing on the overview, so its job is to be right about
 * three things: what needs attention, what does not, and what it could not see.
 * The severity arithmetic is covered in `severity.test.js`; these tests pin what
 * the user actually reads.
 */
describe("AttentionBand — the four states", () => {
  it("lists what needs attention, most severe first, with an action", () => {
    render(
      <AttentionBand
        values={{ mfaAdoption: 36, lockedAccounts: 1, unverifiedEmails: 0 }}
      />,
    );

    expect(screen.getByText("Needs attention")).toBeInTheDocument();
    // Both flagged indicators are `danger`, so the word appears once per item.
    expect(screen.getAllByText("Danger")).toHaveLength(2);
    expect(
      screen.getByText(/MFA adoption is below the 50% danger threshold/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Accounts are locked after failed sign-ins"),
    ).toBeInTheDocument();

    // Each flagged indicator links to a view that can actually answer it.
    expect(
      screen.getByRole("link", { name: /Review accounts without 2FA/ }),
    ).toHaveAttribute("href", "/superadmin/users?mfaEnabled=false");
    expect(
      screen.getByRole("link", { name: /View audit logs/ }),
    ).toHaveAttribute("href", "/superadmin/audit-logs");

    // The healthy indicator is not listed: the band reports problems, and the
    // "all clear" line covers the other case.
    expect(
      screen.queryByText(/email addresses are unverified/),
    ).not.toBeInTheDocument();
  });

  it("links the unverified item to the rows that produced it", () => {
    // The user list filters on `emailVerified`, so this finding has a view that
    // answers it - and that view is where the per-row "Resend verification"
    // action lives. `false` is what the list reads as "never verified"
    // (`platform-users.service.js` maps it to `emailVerified: null`).
    render(
      <AttentionBand
        values={{ mfaAdoption: 92, lockedAccounts: 0, unverifiedEmails: 3 }}
      />,
    );

    const link = screen.getByRole("link", {
      name: /Review unverified accounts/,
    });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute(
      "href",
      "/superadmin/users?emailVerified=false",
    );
  });

  it("used to state that nothing listed those addresses", () => {
    // The old copy was true when the table could not filter on `emailVerified`.
    // Keeping it now would tell the operator the console cannot do something it
    // can, and would leave the finding with no way to reach the rows.
    render(
      <AttentionBand
        values={{ mfaAdoption: 92, lockedAccounts: 0, unverifiedEmails: 3 }}
      />,
    );

    expect(
      screen.queryByText("Not listed in this console yet"),
    ).not.toBeInTheDocument();
  });

  it("links every item it can raise, including a lone unverified finding", () => {
    // Each indicator names a destination; a finding with no way to reach it is
    // the case this band used to carry, and it must not come back by accident.
    const { container } = render(
      <AttentionBand values={{ unverifiedEmails: 3 }} />,
    );

    expect(container.querySelectorAll("a")).toHaveLength(1);
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "/superadmin/users?emailVerified=false",
    );
  });

  it("states both facts about who acts on 2FA, in both severities", () => {
    // Two clauses, and dropping either one makes the item misleading:
    //   - "members enable 2FA themselves" - the remedy is not the operator's, and
    //     without this the item reads as an instruction the console cannot carry
    //     out.
    //   - "you can send them a reminder" - the console DOES have a lever, and
    //     without this the operator is not told the one thing they can do.
    const clauses =
      "members enable 2FA themselves, and you can send them a reminder";

    const { unmount } = render(<AttentionBand values={{ mfaAdoption: 36 }} />);
    expect(
      screen.getByText(
        `MFA adoption is below the 50% danger threshold — ${clauses}`,
      ),
    ).toBeInTheDocument();
    unmount();

    render(<AttentionBand values={{ mfaAdoption: 70 }} />);
    expect(
      screen.getByText(`MFA adoption is below the 80% target — ${clauses}`),
    ).toBeInTheDocument();
  });

  it("links the 2FA item to the accounts that produced it", () => {
    // `mfaEnabled` is a non-nullable Boolean column, so `false` matches exactly
    // the accounts without 2FA - no null rows to fall outside the filter. The
    // list reads the value through `asBoolean`, then `getUsersDAL` serialises it,
    // then `parseUserListFilters` turns it into `{ mfaEnabled: false }`.
    render(<AttentionBand values={{ mfaAdoption: 36, lockedAccounts: 0 }} />);

    expect(
      screen.getByRole("link", { name: "Review accounts without 2FA" }),
    ).toHaveAttribute("href", "/superadmin/users?mfaEnabled=false");
  });

  it("never repeats a measured figure from the tiles below", () => {
    render(
      <AttentionBand
        values={{ mfaAdoption: 36, lockedAccounts: 1, unverifiedEmails: 4 }}
      />,
    );

    // 36% and the counts are rendered by the state band and the security panel.
    // The threshold (50) may appear - it is policy, not a reading.
    const text = document.body.textContent;
    expect(text).not.toMatch(/36/);
    expect(text).not.toMatch(/\b4 (unverified|email)/i);
  });

  it("raises at most three items", () => {
    const { container } = render(
      <AttentionBand
        values={{ mfaAdoption: 0, lockedAccounts: 9, unverifiedEmails: 9 }}
      />,
    );

    // One `<li>` per item, and the list is bounded by construction.
    expect(container.querySelectorAll("li")).toHaveLength(3);
  });

  it("states an all-clear only when every indicator was measured", () => {
    render(
      <AttentionBand
        values={{ mfaAdoption: 92, lockedAccounts: 0, unverifiedEmails: 0 }}
      />,
    );

    expect(
      screen.getByText("No indicator needs attention."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Indicators unavailable/),
    ).not.toBeInTheDocument();
  });

  it("refuses two of three, and does not call that an all-clear", () => {
    render(<AttentionBand values={{ mfaAdoption: 92, unverifiedEmails: 0 }} />);

    // One indicator was never read: the band says so instead of claiming health.
    expect(
      screen.queryByText("No indicator needs attention."),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/could not be read/)).toBeInTheDocument();
    expect(screen.getByText(/1 indicator/)).toBeInTheDocument();
  });

  it("reports unavailable when nothing could be measured", () => {
    render(<AttentionBand values={{}} />);

    expect(screen.getByText(/Indicators unavailable/)).toBeInTheDocument();
    // Decisively not the all-clear branch.
    expect(
      screen.queryByText("No indicator needs attention."),
    ).not.toBeInTheDocument();
  });

  it("does not turn missing data into an alert", () => {
    // `null` is "unknown", so neither a problem nor a reassurance: no item, and
    // no success claim either.
    render(
      <AttentionBand
        values={{
          mfaAdoption: null,
          lockedAccounts: null,
          unverifiedEmails: null,
        }}
      />,
    );

    expect(screen.queryByText("Danger")).not.toBeInTheDocument();
    expect(screen.queryByText("Warning")).not.toBeInTheDocument();
    expect(
      screen.queryByText("No indicator needs attention."),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Indicators unavailable/)).toBeInTheDocument();
  });

  it("raises a known problem even when the rest is unknown", () => {
    render(<AttentionBand values={{ lockedAccounts: 2 }} />);

    expect(
      screen.getByText("Accounts are locked after failed sign-ins"),
    ).toBeInTheDocument();
    // And it says how much of the picture is missing, without inflating it.
    expect(
      screen.getByText(/2 further indicators could not be measured/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No indicator needs attention."),
    ).not.toBeInTheDocument();
  });

  it("labels severity in words, not by colour alone", () => {
    // WCAG 1.4.1: the tone tokens carry meaning, but the text must carry it too.
    render(<AttentionBand values={{ mfaAdoption: 70 }} />);

    expect(screen.getByText("Warning")).toBeInTheDocument();
    expect(
      screen.getByText(/MFA adoption is below the 80% target/),
    ).toBeInTheDocument();
  });
});

/**
 * No status tone as TEXT on its own `-soft` tint.
 *
 * `--topos-<tone>-soft` is `color-mix(in oklab, <tone> 18%, surface)`, which
 * lifts the background *toward* the tone, so tone-on-own-tint measures 3.99:1
 * (danger) and 4.00:1 (warning) in dark mode — under the 4.5:1 that small text
 * needs. The tone tokens are tuned for `--topos-surface`; the tint is not that
 * ground.
 *
 * The repo-wide source scan in `contrast.test.js` enforces this invariant line
 * by line, so it cannot see classes composed at render time from separate
 * properties. That is exactly how the pairing shipped here: the tint lived in
 * one object property and the tone in another, and the label used an arbitrary
 * `text-[10px]` the scan did not recognise either. This asserts on the composed
 * className, which is what the browser actually resolves.
 */
describe("AttentionBand — no status text on a status tint", () => {
  const TONES = ["brand", "success", "warning", "danger", "info"];

  /** A tone used as text: the tone itself, or its text-serving siblings. */
  const TONE_TEXT =
    /(^|\s)text-topos-(brand|success|warning|danger|info)(-text)?(-strong)?(\s|$)/;

  const offendersIn = (container) =>
    [...container.querySelectorAll("*")].flatMap((element) => {
      // Only TEXT answers to 4.5:1. A glyph is non-text UI, where 3:1 applies,
      // and the medallion's icon is aria-hidden: its meaning is stated in words.
      if ((element.textContent ?? "").trim() === "") return [];

      const className = element.getAttribute("class") ?? "";
      if (!TONE_TEXT.test(className)) return [];

      // The tint may be painted by an ANCESTOR rather than by this element - the
      // contrast that fails is across that pair. Checking each element alone
      // would miss the original defect, where the row carried the tint and a
      // child carried the tone.
      for (
        let node = element;
        node && node !== container.parentElement;
        node = node.parentElement
      ) {
        const cls = node.getAttribute?.("class") ?? "";
        const tint = TONES.find((tone) =>
          cls.includes(`bg-topos-${tone}-soft`),
        );
        if (tint) return [`${tint} tint behind tone text → ${className}`];
      }
      return [];
    });

  it("holds in the attention state, for both severities", () => {
    const { container } = render(
      <AttentionBand
        values={{ mfaAdoption: 36, lockedAccounts: 2, unverifiedEmails: 3 }}
      />,
    );

    // Both branches are on screen, so both are covered.
    expect(screen.getAllByText("Danger").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Warning").length).toBeGreaterThan(0);
    expect(offendersIn(container)).toEqual([]);
  });

  it("holds in the other three states", () => {
    for (const values of [
      { mfaAdoption: 92, lockedAccounts: 0, unverifiedEmails: 0 }, // clear
      { mfaAdoption: 92, unverifiedEmails: 0 }, // partial
      {}, // unavailable
    ]) {
      const { container, unmount } = render(<AttentionBand values={values} />);

      expect(offendersIn(container), JSON.stringify(values)).toEqual([]);
      unmount();
    }
  });

  it("still carries the tone, on a glyph rather than on text", () => {
    const { container } = render(
      <AttentionBand values={{ mfaAdoption: 36 }} />,
    );

    // The fix must not delete the severity colour, only move it off the text.
    const medallions = container.querySelectorAll('[class*="-soft"]');
    expect(medallions).toHaveLength(1);

    const medallion = medallions[0];
    expect(medallion.getAttribute("class")).toContain("bg-topos-danger-soft");
    // It wraps an icon and no text: the word "Danger" is a sibling, in ink.
    expect(medallion.textContent.trim()).toBe("");
    expect(medallion.querySelector("svg")).not.toBeNull();
  });
});
