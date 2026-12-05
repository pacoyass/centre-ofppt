import { UnavailableNote } from "./overview-primitives";

/**
 * The signup trend: CSS bars, a CSS-only period selector, no chart library.
 *
 * ## Why no chart library, and no client component
 *
 * A trend of a few dozen integers is a row of rectangles. Drawing it server-side
 * keeps the route's JavaScript unchanged - no library, no hydration, no client
 * component - and the bars arrive inside the HTML rather than after it. The
 * period control is three radio inputs styled with `peer-checked`, so switching
 * window costs no JavaScript either: every window's markup is already in the
 * document and the browser only changes which one is displayed. The console
 * already ships one heavy chart library for `/admin`; this page does not need a
 * second dependency to show a month of counts.
 *
 * ## Why each period's classes are written out
 *
 * Tailwind scans source text for complete class names, so a class built as
 * `peer-checked/${days}:flex` generates no CSS at all - the control would look
 * right and do nothing. Every period therefore states its variant classes as
 * literal strings in `PERIODS`, and adding a period means adding them there.
 *
 * ## What a zero means
 *
 * Once a window exists, every point in it was read: the backend produced the
 * window from a successful aggregate, so a day at `0` is a measured day without a
 * signup. A zero day is therefore drawn as an empty track - a visible real zero,
 * not a gap. When the window is missing (`growth: null`) the component renders
 * `UnavailableNote` instead, and never a flat line at zero.
 *
 * ## What the selector never claims
 *
 * A window is offered only when the delivered series actually spans it, so a
 * label can never describe bars the payload does not contain. The windows are
 * trailing slices of one calendar-day series - not the platform's rolling
 * 24h/7d/30d counters, which answer a slightly different question and are stated
 * elsewhere on this page as such.
 */

/**
 * The selectable windows, shortest first. `peer`, `panel`, `active` and `focus`
 * must stay literal: see the note above about Tailwind's source scanning. `peer`
 * is the marker the CSS matches; without it on the input, `peer-checked/*` never
 * fires and every window stays hidden.
 */
const PERIODS = [
  {
    days: 7,
    label: "7 days",
    panel: "peer-checked/7:flex",
    active:
      "peer-checked/7:border peer-checked/7:border-topos-line peer-checked/7:bg-topos-surface peer-checked/7:text-topos-ink",
    focus: "peer-focus-visible/7:ring-2 peer-focus-visible/7:ring-topos-focus",
    peer: "peer/7",
  },
  {
    days: 14,
    label: "14 days",
    panel: "peer-checked/14:flex",
    active:
      "peer-checked/14:border peer-checked/14:border-topos-line peer-checked/14:bg-topos-surface peer-checked/14:text-topos-ink",
    focus:
      "peer-focus-visible/14:ring-2 peer-focus-visible/14:ring-topos-focus",
    peer: "peer/14",
  },
  {
    days: 30,
    label: "30 days",
    panel: "peer-checked/30:flex",
    active:
      "peer-checked/30:border peer-checked/30:border-topos-line peer-checked/30:bg-topos-surface peer-checked/30:text-topos-ink",
    focus:
      "peer-focus-visible/30:ring-2 peer-focus-visible/30:ring-topos-focus",
    peer: "peer/30",
  },
];

/** The window shown before the visitor picks one: the whole delivered series. */
const DEFAULT_PERIOD_DAYS = 30;

const sumOf = (points) =>
  points.reduce((total, point) => total + point.count, 0);

/** Label an ISO day as `d Mon`, in UTC so it matches the point it came from. */
function formatDay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const day = date.getUTCDate();
  const month = date.toLocaleString("en-GB", {
    month: "short",
    timeZone: "UTC",
  });
  return `${day} ${month}`;
}

export function SignupTrend({ growth }) {
  const series = Array.isArray(growth?.series) ? growth.series : null;
  const windowDays = growth?.windowDays ?? series?.length ?? null;

  if (!series || series.length === 0 || !windowDays) {
    return (
      <UnavailableNote title="Platform growth unavailable">
        The signup series could not be retrieved, so no trend is shown. An
        unreachable series is not a flat line at zero: this panel will not draw
        days it did not receive.
      </UnavailableNote>
    );
  }

  // A window is offered only when the series spans it. With fewer than two
  // offerable windows the control is noise, so the whole series is drawn and no
  // selector is rendered.
  const offerable = PERIODS.filter((period) => period.days <= series.length);
  const showSelector = offerable.length > 1;
  const windows = showSelector
    ? offerable
    : [
        {
          days: series.length,
          label: null,
          peer: "",
          panel: "",
          active: "",
          focus: "",
        },
      ];

  const defaultDays = showSelector
    ? (windows.find((w) => w.days === DEFAULT_PERIOD_DAYS) ?? windows.at(-1))
        .days
    : series.length;

  return (
    <figure className="flex flex-col gap-4 px-5 py-4">
      {/*
        The radios sit first so that both the labels and every window panel are
        later siblings and can be styled by `peer-checked/*`. They are visually
        hidden but stay in the tab order, and a radio group is arrow-key driven
        natively.
      */}
      {showSelector &&
        windows.map((w) => (
          <input
            key={w.days}
            type="radio"
            name="growth-period"
            id={`growth-period-${w.days}`}
            defaultChecked={w.days === defaultDays}
            className={`sr-only ${w.peer}`}
          />
        ))}

      {showSelector && (
        // A fieldset is the element that groups form controls, so the radio set
        // is named by its legend rather than by a role on a div. The legend is
        // visually hidden: the labels already say which window each option is,
        // and the group only needs a name for assistive technology.
        <fieldset className="m-0 min-w-0 border-0 p-0">
          <legend className="sr-only">Signup trend window</legend>
          <div className="flex w-fit items-center gap-1 rounded-topos-2 border border-topos-line bg-topos-surface-sunken p-1">
            {windows.map((w) => (
              <label
                key={w.days}
                htmlFor={`growth-period-${w.days}`}
                className={`cursor-pointer rounded-topos-2 border border-transparent px-2.5 py-1 text-[11px] font-medium text-topos-ink-muted transition-colors hover:text-topos-ink ${w.active} ${w.focus}`}
              >
                {w.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {windows.map((w) => {
        const points = series.slice(-w.days);
        const total = sumOf(points);
        const activeDays = points.filter((point) => point.count > 0).length;
        // A bar's height is relative to the busiest day in the window. `|| 1`
        // keeps a window with no signups at all from dividing by zero; every bar
        // is then at its track's baseline, which is the honest picture.
        const busiest = Math.max(1, ...points.map((point) => point.count));

        return (
          <div
            key={w.days}
            // With a selector, every panel starts hidden and its own checked
            // radio reveals it. Without one there is nothing to switch, so the
            // single panel is shown outright.
            className={`${showSelector ? "hidden" : "flex"} flex-col gap-4 ${w.panel}`}
            data-window-days={w.days}
          >
            <div
              role="img"
              aria-label={`Signups per day over the last ${w.days} days: ${total} in total, on ${activeDays} ${activeDays === 1 ? "day" : "days"}. Every day's value is listed under "Daily values" below.`}
              className="flex h-24 items-end gap-[2px] sm:h-32"
            >
              {points.map((point) => (
                <div
                  key={point.date}
                  aria-hidden="true"
                  // The track is always drawn, so a zero day reads as an empty
                  // day rather than as missing data.
                  className="flex h-full flex-1 flex-col justify-end rounded-sm bg-topos-surface-sunken"
                  title={`${formatDay(point.date)}: ${point.count} ${point.count === 1 ? "signup" : "signups"}`}
                >
                  <div
                    className="w-full rounded-sm bg-topos-brand"
                    style={{
                      height:
                        point.count === 0
                          ? "0"
                          : `${(point.count / busiest) * 100}%`,
                    }}
                  />
                </div>
              ))}
            </div>

            <div className="flex items-baseline justify-between gap-3 text-[11px] text-topos-ink-subtle">
              <span>{formatDay(points[0].date)}</span>
              <span>{formatDay(points.at(-1).date)}</span>
            </div>

            {/* One figure for the window on screen. It is the sum of the bars
                drawn above it, so the number and the picture cannot disagree. */}
            <dl className="flex items-baseline gap-2 border-t border-topos-line pt-3">
              <dt className="text-[11px] text-topos-ink-muted">
                Signups in the last {w.days} days
              </dt>
              <dd className="font-topos-mono text-sm font-semibold text-topos-ink tabular-nums">
                {total}
              </dd>
            </dl>

            {/*
              A `title` tooltip only exists on hover, so it is invisible to touch
              and to keyboard users. The same values are listed here as real text,
              in a native disclosure that costs no JavaScript.
            */}
            <details>
              <summary className="cursor-pointer font-medium text-topos-brand-text">
                Daily values
              </summary>
              <p className="mt-1 text-[11px] text-topos-ink-subtle">
                Signups per day over the last {w.days} days
              </p>
              {/*
                A fixed-height scroller: thirty rows would otherwise stretch the
                panel far past the chart they annotate. `data-lenis-prevent` keeps
                Lenis from hijacking the wheel, as in the other scrollable tables.

                A `<dl>` grid rather than a two-column table: the panel is wide, so
                a table stretched `Day` and `Signups` hundreds of pixels apart and
                a value sat far from the day it belongs to. Paired cells keep each
                day next to its own count and still use the width.
              */}
              <div
                className="mt-2 max-h-56 min-h-0 overflow-y-auto"
                data-lenis-prevent
              >
                <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-4">
                  {points.map((point) => (
                    <div
                      key={point.date}
                      className="flex items-baseline gap-3 border-b border-topos-line/60 py-0.5"
                    >
                      {/* Fixed width so the counts line up as a column while
                          each number stays beside its own day: a stretched
                          `justify-between` cell pushed the two hundreds of pixels
                          apart, which is what made the values hard to read. */}
                      <dt className="w-12 shrink-0 text-[11px] text-topos-ink-muted">
                        <time dateTime={point.date}>
                          {formatDay(point.date)}
                        </time>
                      </dt>
                      <dd className="font-topos-mono text-[11px] text-topos-ink tabular-nums">
                        {point.count}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            </details>
          </div>
        );
      })}

      <figcaption className="text-[11px] leading-relaxed text-topos-ink-subtle">
        The total is the sum of the bars above, so it always agrees with what is
        drawn. A day at zero was read and held no signup; a series that could
        not be read is reported as unavailable instead.
      </figcaption>

      <p className="text-[11px] leading-relaxed text-topos-ink-subtle">
        The series is a calendar-day window; the platform's rolling 24h/7d/30d
        counters answer a slightly different question and are not shown here as
        the same figure.
      </p>
    </figure>
  );
}
