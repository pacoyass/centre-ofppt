import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Persisting the language choice.
 *
 * This is a **public, unauthenticated** action whose value ends up in a cookie
 * that every later request carries and that selects what the page renders, so the
 * two things worth proving are that it validates before writing and that it writes
 * the attributes it claims to.
 */
const { cookieSetMock, cookieStoreMock } = vi.hoisted(() => {
  const set = vi.fn();
  return { cookieSetMock: set, cookieStoreMock: { set } };
});

vi.mock("next/headers", () => ({
  cookies: async () => cookieStoreMock,
}));

import { setLocaleAction } from "@/actions/locale";

/** A minimal `FormData` stand-in; the action only ever reads `locale`. */
const form = (locale) => ({ get: (key) => (key === "locale" ? locale : null) });

beforeEach(() => {
  cookieSetMock.mockReset();
});

describe("setLocaleAction", () => {
  it.each([
    "fr",
    "ar",
    "en",
  ])("stores a supported locale (%s)", async (locale) => {
    const state = await setLocaleAction(null, form(locale));

    expect(state).toEqual({ locale });
    expect(cookieSetMock).toHaveBeenCalledTimes(1);
    const [name, value] = cookieSetMock.mock.calls[0];
    expect(name).toBe("topos-locale");
    expect(value).toBe(locale);
  });

  it("writes the cookie attributes the feature depends on", async () => {
    await setLocaleAction(null, form("fr"));

    const [, , options] = cookieSetMock.mock.calls[0];
    // Server-side only: nothing in the browser needs to read the preference, and
    // `httpOnly` keeps it out of reach of a script if anything ever tries.
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    // Set by a same-site form post, read on every route.
    expect(options.path).toBe("/");
    // A language choice does not expire; a year is the conventional ceiling.
    expect(options.maxAge).toBe(60 * 60 * 24 * 365);
    // `secure` must follow the environment rather than be hardcoded either way.
    expect(options.secure).toBe(process.env.NODE_ENV === "production");
  });

  it.each([
    ["an unsupported language", "de"],
    ["a regional tag it does not narrow", "de-DE"],
    ["empty", ""],
    ["a number", 42],
    ["an object", { toString: () => "fr" }],
    ["missing", undefined],
    ["null", null],
  ])("refuses %s without writing a cookie", async (_label, value) => {
    const state = await setLocaleAction(null, form(value));

    expect(state).toEqual({ error: "unsupported-locale" });
    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it("does not treat a prototype key as a locale", async () => {
    // `isLocale` uses `LOCALES.includes`, not a property lookup, so inherited
    // names like `constructor` cannot slip through as valid.
    for (const value of ["constructor", "toString", "__proto__"]) {
      const state = await setLocaleAction(null, form(value));
      expect(state).toEqual({ error: "unsupported-locale" });
    }
    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it("overwrites a previous choice rather than adding a second cookie", async () => {
    await setLocaleAction(null, form("fr"));
    await setLocaleAction(null, form("en"));

    expect(cookieSetMock).toHaveBeenCalledTimes(2);
    expect(cookieSetMock.mock.calls[0][1]).toBe("fr");
    expect(cookieSetMock.mock.calls[1][1]).toBe("en");
    // Same name both times: `set` replaces, so the header cannot accumulate.
    expect(cookieSetMock.mock.calls[0][0]).toBe(cookieSetMock.mock.calls[1][0]);
  });
});
