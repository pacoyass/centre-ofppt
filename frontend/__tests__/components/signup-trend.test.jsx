import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SignupTrend } from "@/components/superadmin/signup-trend";

/**
 * A 30-point window: 3 signups on one day, 1 on another, zeros elsewhere.
 *
 * The totals this fixture produces are deliberately distinct per window:
 * last 7 days = 1, last 14 = 4, whole window = 9. Equal totals would let a
 * wiring mistake pass, because every window would agree with every other.
 */
const windowOf = (overrides = {}) => {
  const series = Array.from({ length: 30 }, (_, index) => ({
    date: new Date(Date.UTC(2026, 9, 22 + index)).toISOString().split("T")[0],
    count: 0,
  }));
  series[0].count = 5; // only inside the 30-day window
  series[22].count = 3; // inside 14 and 30, outside 7
  series[25].count = 1; // inside 7, 14 and 30

  return { windowDays: 30, series, ...overrides };
};

const WINDOWS = [7, 14, 30];

/** The panels, one per offered window. */
const panelsOf = (container) => [
  ...container.querySelectorAll("[data-window-days]"),
];

const panelFor = (container, days) =>
  container.querySelector(`[data-window-days="${days}"]`);

const barsOf = (panel) => [...panel.querySelectorAll("[role='img'] > div")];

const totalOf = (panel) => panel.querySelector("dd").textContent;

const valueCellsOf = (panel) => [...panel.querySelectorAll("details dl > div")];

describe("SignupTrend — CSS bars, honest zeros", () => {
  it("says unavailable instead of drawing a flat line at zero", () => {
    render(<SignupTrend growth={null} />);

    expect(screen.getByText("Platform growth unavailable")).toBeInTheDocument();
    expect(
      screen.queryByText(/An unreachable series is not a flat line at zero/),
    ).toBeInTheDocument();
    // No bars, no invented trend.
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("treats an unusable window as unavailable", () => {
    for (const growth of [
      {},
      { windowDays: 30, series: null },
      { windowDays: 30, series: [] },
      { windowDays: 0, series: [{ date: "2026-11-20", count: 1 }] },
      undefined,
    ]) {
      const { unmount, container } = render(<SignupTrend growth={growth} />);

      expect(
        container.textContent,
        `growth=${JSON.stringify(growth)} must read as unavailable`,
      ).toMatch(/Platform growth unavailable/);
      unmount();
    }
  });

  it("ships no chart library and no client boundary", () => {
    // The decision this guards: a few dozen integers do not justify a client
    // bundle. The selector below is CSS-only precisely so this stays true.
    const source = fs.readFileSync(
      path.join(process.cwd(), "components", "superadmin", "signup-trend.jsx"),
      "utf8",
    );

    expect(source).not.toMatch(/recharts/i);
    expect(source).not.toMatch(/"use client"/);
  });
});

describe("SignupTrend — the window selector is CSS-only", () => {
  it("offers one radio per window the series can fill", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    const radios = [
      ...container.querySelectorAll('input[name="growth-period"]'),
    ];

    expect(radios).toHaveLength(WINDOWS.length);
    expect(radios.map((radio) => radio.id)).toEqual(
      WINDOWS.map((days) => `growth-period-${days}`),
    );
    expect(radios.every((radio) => radio.type === "radio")).toBe(true);
  });

  it("checks the widest window before the visitor picks one", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    const checked = [
      ...container.querySelectorAll('input[name="growth-period"]'),
    ].filter((radio) => radio.checked);

    expect(checked.map((radio) => radio.id)).toEqual(["growth-period-30"]);
  });

  it("labels every radio, so each option has a name", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    for (const days of WINDOWS) {
      const label = container.querySelector(
        `label[for="growth-period-${days}"]`,
      );
      expect(label, `window ${days} needs a label`).not.toBeNull();
      expect(label.textContent.trim()).toBe(`${days} days`);
    }
  });

  it("carries the peer marker each panel's checked rule matches", () => {
    // The CSS is `.peer-checked\/N\:flex:is(:where(.peer\/N):checked~*)`. Without
    // the literal `peer/N` on the input that selector never matches and EVERY
    // panel stays hidden - the control would render and do nothing.
    const { container } = render(<SignupTrend growth={windowOf()} />);

    for (const days of WINDOWS) {
      const radio = container.querySelector(`#growth-period-${days}`);
      expect(radio.className, `radio ${days} needs its peer marker`).toContain(
        `peer/${days}`,
      );
    }
  });

  it("gives every panel the variant class its own radio drives", () => {
    // Tailwind generates nothing for a class built at runtime, so each period
    // states its variants literally. This asserts the wiring exists on both
    // sides; the generated CSS itself is verified against a production build.
    const { container } = render(<SignupTrend growth={windowOf()} />);

    for (const days of WINDOWS) {
      const panel = panelFor(container, days);
      expect(panel, `panel ${days} must exist`).not.toBeNull();
      expect(panel.className).toContain(`peer-checked/${days}:flex`);
      // Every panel starts hidden until its radio is checked.
      expect(panel.className).toContain("hidden");
    }
  });

  it("renders every window at once, so switching needs no JavaScript", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    expect(panelsOf(container).map((p) => p.dataset.windowDays)).toEqual(
      WINDOWS.map(String),
    );
  });
});

describe("SignupTrend — each window is internally consistent", () => {
  it("draws exactly as many bars as the window claims", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    for (const days of WINDOWS) {
      expect(barsOf(panelFor(container, days))).toHaveLength(days);
    }
  });

  it("prints a total equal to the sum of its own bars", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    // 9 = 5 + 3 + 1 (whole window), 4 = 3 + 1 (last 14), 1 (last 7).
    expect(totalOf(panelFor(container, 30))).toBe("9");
    expect(totalOf(panelFor(container, 14))).toBe("4");
    expect(totalOf(panelFor(container, 7))).toBe("1");
  });

  it("names the window in the total's label and in the chart's name", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);

    for (const days of WINDOWS) {
      const panel = panelFor(container, days);
      expect(panel.querySelector("dt").textContent).toBe(
        `Signups in the last ${days} days`,
      );
      expect(
        panel.querySelector("[role='img']").getAttribute("aria-label"),
      ).toMatch(new RegExp(`last ${days} days`));
    }
  });

  it("lists one value per day as text, so no tooltip is required", () => {
    // A `title` tooltip only appears on hover; the disclosure must not need it.
    const growth = windowOf();
    const { container } = render(<SignupTrend growth={growth} />);

    for (const days of WINDOWS) {
      const cells = valueCellsOf(panelFor(container, days));
      expect(cells).toHaveLength(days);

      // Each window is the tail of the series, so its first cell is `days` back
      // from the end - not the first day of the whole series.
      const points = growth.series.slice(-days);
      const first = cells[0];
      const last = cells.at(-1);

      expect(first.querySelector("time").getAttribute("datetime")).toBe(
        points[0].date,
      );
      expect(first.querySelector("dd").textContent).toBe(
        String(points[0].count),
      );
      expect(last.querySelector("time").getAttribute("datetime")).toBe(
        points.at(-1).date,
      );
    }
  });

  it("renders a zero day as an empty track, not as a gap", () => {
    const { container } = render(<SignupTrend growth={windowOf()} />);
    const bars = barsOf(panelFor(container, 30));

    // Every day has a track, including the 27 with no signup...
    expect(bars).toHaveLength(30);
    // ...and the fill inside a zero day has no height.
    expect(parseFloat(bars[1].querySelector("div").style.height)).toBe(0);
    // A day with signups is filled proportionally to the busiest day.
    const busiest = bars[0].querySelector("div");
    expect(busiest.style.height).toBe("100%");
    // The middling day (3 of 5) is three fifths of the way up.
    expect(parseFloat(bars[22].querySelector("div").style.height)).toBeCloseTo(
      60,
      1,
    );
  });
});

describe("SignupTrend — windows the series cannot fill", () => {
  it("offers only the windows the delivered series spans", () => {
    const growth = windowOf();
    growth.series = growth.series.slice(-20);
    growth.windowDays = 20;

    const { container } = render(<SignupTrend growth={growth} />);

    // 7 and 14 fit in 20 days; 30 does not, so no label can describe bars the
    // payload never carried.
    expect(panelsOf(container).map((p) => p.dataset.windowDays)).toEqual([
      "7",
      "14",
    ]);
  });

  it("hides the selector and draws the whole series when fewer than two fit", () => {
    const growth = windowOf();
    growth.series = growth.series.slice(-5);
    growth.windowDays = 5;

    const { container } = render(<SignupTrend growth={growth} />);

    // A selector with one option is noise.
    expect(
      container.querySelectorAll('input[name="growth-period"]'),
    ).toHaveLength(0);
    expect(container.querySelector("fieldset")).toBeNull();

    // The single panel is shown outright rather than left `hidden`.
    const panel = panelsOf(container)[0];
    expect(panel.dataset.windowDays).toBe("5");
    expect(panel.className).toContain("flex");
    expect(panel.className).not.toContain("hidden");
    expect(barsOf(panel)).toHaveLength(5);
  });

  it("survives a window with no signups at all", () => {
    const growth = windowOf();
    for (const point of growth.series) point.count = 0;

    const { container } = render(<SignupTrend growth={growth} />);

    // No division by zero, and the zeros are stated as real facts.
    for (const days of WINDOWS) {
      const panel = panelFor(container, days);
      expect(barsOf(panel)).toHaveLength(days);
      expect(totalOf(panel)).toBe("0");
    }
  });
});
