import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/lib/i18n";

/**
 * The appeal page renders in the visitor's locale — i18n phase 2, pilot.
 *
 * Owner decision: French is the default. Two properties matter here and neither is
 * cosmetic:
 *
 * 1. **The document body carries its own `lang` and `dir`.** The site chrome
 *    around it is still English, so `<html lang>` stays `en`; announcing French or
 *    Arabic text as English would make a screen reader mispronounce it. Arabic must
 *    also flip `dir` on the body without mirroring the still-LTR chrome.
 * 2. **The neutral state stays neutral in every language.** No locale may hint
 *    that an account exists — that wording is a security property, and it is
 *    checked here as rendered output rather than only in the catalogue.
 */
const { fetchUserMock, grantStatusMock, localeMock } = vi.hoisted(() => ({
  fetchUserMock: vi.fn(),
  grantStatusMock: vi.fn(),
  localeMock: vi.fn(),
}));

vi.mock("@/lib/i18n/server", () => ({ readLocale: () => localeMock() }));
vi.mock("@/actions/auth-queries", () => ({
  fetchUser: fetchUserMock,
  getSuspensionAppealGrantStatus: grantStatusMock,
}));
vi.mock("@/components/auth/SuspensionAppealLinkForm", () => ({
  SuspensionAppealLinkForm: () => <div data-testid="private-link-form" />,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/auth/roles", () => ({ getPostLoginUrl: () => "/account" }));
vi.mock("next/navigation", () => ({
  // The public shell reads the pathname to highlight the active nav entry.
  usePathname: () => "/appeal",
  redirect: () => {},
}));

import AppealPage from "@/app/appeal/page";

/** Render the neutral state: no grant, no session. */
async function renderNeutral() {
  fetchUserMock.mockResolvedValue(null);
  grantStatusMock.mockResolvedValue({ valid: false });
  render(await AppealPage());
  // The translated block is the only element with a `lang` attribute.
  return document.querySelector("main [lang]");
}

/** Render the grant-gated state. */
async function renderGranted() {
  fetchUserMock.mockResolvedValue(null);
  grantStatusMock.mockResolvedValue({ valid: true });
  render(await AppealPage());
  return document.querySelector("main [lang]");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the appeal page in French (the default)", () => {
  it("renders the French neutral state and marks the body as French", async () => {
    localeMock.mockResolvedValue("fr");
    const body = await renderNeutral();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: MESSAGES.fr.appeal.privateTitle,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(MESSAGES.fr.appeal.privateBody),
    ).toBeInTheDocument();
    expect(body).toHaveAttribute("lang", "fr");
    expect(body).toHaveAttribute("dir", "ltr");
  });
});

describe("the appeal page in English", () => {
  it("renders the English copy the content freeze pins", async () => {
    localeMock.mockResolvedValue("en");
    const body = await renderNeutral();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: MESSAGES.en.appeal.privateTitle,
      }),
    ).toBeInTheDocument();
    expect(body).toHaveAttribute("lang", "en");
  });
});

describe("the appeal page in Arabic", () => {
  it("renders Arabic and flips the body to RTL without touching the chrome", async () => {
    localeMock.mockResolvedValue("ar");
    const body = await renderGranted();

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: MESSAGES.ar.appeal.suspendTitle,
      }),
    ).toBeInTheDocument();
    expect(body).toHaveAttribute("lang", "ar");
    expect(body).toHaveAttribute("dir", "rtl");
    // The document element itself is NOT mirrored: the chrome is still LTR.
    expect(document.documentElement.getAttribute("dir")).not.toBe("rtl");
  });
});

describe("the chrome follows the document's locale", () => {
  it("translates the header navigation along with the page", async () => {
    localeMock.mockResolvedValue("fr");
    await renderNeutral();

    // The header is a Client Component and cannot resolve the locale itself, so
    // this proves the server-resolved labels actually reached it — otherwise a
    // French document would sit inside an English frame.
    expect(
      screen.getAllByRole("link", { name: MESSAGES.fr.chrome.navPlatform })
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", { name: MESSAGES.en.chrome.navPlatform }),
    ).toBeNull();
    // The two doors are translated too; they are the header's primary actions.
    expect(
      screen.getAllByRole("link", { name: MESSAGES.fr.chrome.studentSpace })
        .length,
    ).toBeGreaterThan(0);
  });

  it("leaves the header English when the locale is English", async () => {
    localeMock.mockResolvedValue("en");
    await renderNeutral();

    expect(
      screen.getAllByRole("link", { name: MESSAGES.en.chrome.navPlatform })
        .length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", { name: MESSAGES.fr.chrome.navPlatform }),
    ).toBeNull();
  });

  it("translates the footer columns along with the rest of the page", async () => {
    localeMock.mockResolvedValue("fr");
    await renderNeutral();

    // The footer is the page's other piece of chrome, and it is built from a
    // nested structure rather than a flat label, so it gets its own assertion.
    expect(
      screen.getAllByRole("link", {
        name: MESSAGES.fr.chrome.footerPrivacyPolicy,
      }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.queryByRole("link", {
        name: MESSAGES.en.chrome.footerPrivacyPolicy,
      }),
    ).toBeNull();
    // The tagline is prose, not a link: assert it as text.
    expect(
      screen.getByText(MESSAGES.fr.chrome.footerTagline),
    ).toBeInTheDocument();
  });

  it("keeps every header href pointing at the same route in every locale", async () => {
    // A translated label must never change a destination: the routes are the
    // contract, the words are not.
    const destinations = [];
    for (const locale of ["fr", "en", "ar"]) {
      // Each locale gets a clean DOM: React Testing Library only auto-cleans
      // between tests, and links from the previous render would otherwise be
      // counted again and make the sets differ for the wrong reason.
      cleanup();
      localeMock.mockResolvedValue(locale);
      await renderNeutral();
      const links = screen
        .getAllByRole("link")
        .map((el) => el.getAttribute("href"))
        .filter((href) => href?.startsWith("/"));
      destinations.push(links.sort().join("|"));
    }
    expect(new Set(destinations).size).toBe(1);
  });
});

describe("the neutral state never reveals that an account exists", () => {
  it.each([
    "fr",
    "en",
    "ar",
  ])("keeps the %s private notice free of suspension wording", async (locale) => {
    localeMock.mockResolvedValue(locale);
    await renderNeutral();

    const text = document.body.textContent ?? "";
    // The neutral page must not name a suspension in any language.
    expect(text).not.toMatch(/suspend|suspendu|موقوف/i);
    // ...and it must not address "your account".
    expect(text).not.toMatch(/your account|votre compte|حسابك/i);
    // What it may say is that the link is private.
    expect(text).toMatch(
      new RegExp(
        [MESSAGES[locale].appeal.privateBody.slice(0, 18)].join(""),
        "i",
      ),
    );
  });

  it.each([
    "fr",
    "en",
    "ar",
  ])("only the granted state mentions suspension in %s", async (locale) => {
    localeMock.mockResolvedValue(locale);
    await renderGranted();
    const text = document.body.textContent ?? "";
    expect(text).toMatch(
      new RegExp(MESSAGES[locale].appeal.suspendTitle.slice(0, 12), "i"),
    );
  });
});
