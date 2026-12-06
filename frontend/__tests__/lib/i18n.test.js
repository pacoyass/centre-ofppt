import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  directionOf,
  flattenKeys,
  getTranslator,
  isLocale,
  LOCALES,
  MESSAGES,
  resolveLocale,
  SOURCE_LOCALE,
  translate,
} from "@/lib/i18n";

/**
 * The i18n foundation.
 *
 * Owner decision (2026-12-06): French, Arabic and English, **French default**.
 * This suite pins the mechanics that the later translation phases rely on, and the
 * two guards that matter most are the ones that fail loudly:
 *
 * - **parity** — a string added to English must not ship untranslated;
 * - **fallback** — a gap must show real copy, never an empty string or a key.
 */
describe("the locale set", () => {
  it("ships exactly the three decided locales, with French as the default", () => {
    expect(LOCALES).toEqual(["fr", "ar", "en"]);
    expect(DEFAULT_LOCALE).toBe("fr");
    // English is what the current strings are written in, which is why it is the
    // fallback language — not because it is the default.
    expect(SOURCE_LOCALE).toBe("en");
  });

  it("has a catalogue for every locale", () => {
    for (const locale of LOCALES) {
      expect(MESSAGES[locale], `missing catalogue for ${locale}`).toBeDefined();
    }
  });
});

describe("resolveLocale", () => {
  it("accepts a supported locale", () => {
    expect(resolveLocale("fr")).toBe("fr");
    expect(resolveLocale("ar")).toBe("ar");
    expect(resolveLocale("en")).toBe("en");
  });

  it("narrows a regional tag to its base language", () => {
    expect(resolveLocale("fr-FR")).toBe("fr");
    expect(resolveLocale("ar-MA")).toBe("ar");
    expect(resolveLocale("en-GB")).toBe("en");
    expect(resolveLocale("FR")).toBe("fr");
  });

  it("falls back to French for anything it cannot use, never to an empty value", () => {
    for (const bad of [undefined, null, "", "   ", "de", "xx-YY", 42, {}, []]) {
      expect(resolveLocale(bad)).toBe(DEFAULT_LOCALE);
    }
  });

  it("narrows with isLocale", () => {
    expect(isLocale("fr")).toBe(true);
    expect(isLocale("de")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});

describe("directionOf", () => {
  it("marks Arabic right-to-left and everything else ltr", () => {
    expect(directionOf("ar")).toBe("rtl");
    expect(directionOf("fr")).toBe("ltr");
    expect(directionOf("en")).toBe("ltr");
  });

  it("defaults to ltr for an unusable value, so a bad cookie cannot mirror a page", () => {
    expect(directionOf(undefined)).toBe("ltr");
    expect(directionOf("he")).toBe("ltr");
  });
});

describe("translate", () => {
  it("resolves a nested key in the requested locale", () => {
    expect(translate("fr", "appeal.privateTitle")).toBe("Accès privé");
    expect(translate("ar", "appeal.privateTitle")).toBe("وصول خاص");
    expect(translate("en", "appeal.privateTitle")).toBe("Private access");
  });

  it("falls back to the source locale when a translation is missing", () => {
    // Simulated gap: a key that exists only in English.
    const original = MESSAGES.fr.appeal.checkLink;
    delete MESSAGES.fr.appeal.checkLink;
    try {
      expect(translate("fr", "appeal.checkLink")).toBe(
        MESSAGES.en.appeal.checkLink,
      );
    } finally {
      MESSAGES.fr.appeal.checkLink = original;
    }
  });

  it("returns the key itself when no catalogue has it, so the gap is visible", () => {
    expect(translate("fr", "appeal.doesNotExist")).toBe("appeal.doesNotExist");
  });

  it("returns a string for nonsense input rather than throwing", () => {
    expect(typeof translate(undefined, "appeal.privateTitle")).toBe("string");
    expect(translate("fr", undefined)).toBe("");
    expect(translate("fr", "")).toBe("");
  });

  it("substitutes declared placeholders and leaves unknown ones visible", () => {
    // No shipped key takes a parameter yet, so the contract is pinned against a
    // temporary entry. This is the shape the first parameterised string (a name, a
    // count, a date) will rely on.
    MESSAGES.en.__test = "Hello {name}, {count} items";
    try {
      expect(translate("en", "__test", { name: "Amina", count: 3 })).toBe(
        "Hello Amina, 3 items",
      );
      // An undeclared placeholder stays visible rather than becoming "undefined".
      expect(translate("en", "__test", { name: "Amina" })).toBe(
        "Hello Amina, {count} items",
      );
      // No vars at all: the template passes through untouched.
      expect(translate("en", "__test")).toBe("Hello {name}, {count} items");
      // A value that happens to be a number or a boolean still renders.
      expect(translate("en", "__test", { name: 7, count: false })).toBe(
        "Hello 7, false items",
      );
    } finally {
      delete MESSAGES.en.__test;
    }
  });

  it("does not treat a catalogue object as a string", () => {
    // `appeal` is a namespace, not a leaf: asking for it must not render "[object
    // Object]" into the page.
    expect(translate("fr", "appeal")).toBe("appeal");
  });
});

describe("getTranslator", () => {
  it("binds the locale and exposes it with its direction", () => {
    const t = getTranslator("ar");
    expect(t.locale).toBe("ar");
    expect(t.dir).toBe("rtl");
    expect(t("appeal.privateTitle")).toBe("وصول خاص");
  });

  it("binds the default when handed something unusable", () => {
    const t = getTranslator("de");
    expect(t.locale).toBe(DEFAULT_LOCALE);
    expect(t.dir).toBe("ltr");
  });
});

describe("catalogue parity", () => {
  it("has exactly the same keys in every locale", () => {
    const reference = flattenKeys(MESSAGES[SOURCE_LOCALE]);
    expect(reference.length).toBeGreaterThan(0);

    for (const locale of LOCALES) {
      if (locale === SOURCE_LOCALE) continue;
      const keys = flattenKeys(MESSAGES[locale]);
      const missing = reference.filter((key) => !keys.includes(key));
      const extra = keys.filter((key) => !reference.includes(key));
      expect(missing, `${locale} is missing: ${missing.join(", ")}`).toEqual(
        [],
      );
      expect(
        extra,
        `${locale} has keys ${SOURCE_LOCALE} lacks: ${extra.join(", ")}`,
      ).toEqual([]);
    }
  });

  it("has no empty or non-string entries", () => {
    for (const locale of LOCALES) {
      for (const key of flattenKeys(MESSAGES[locale])) {
        const value = key
          .split(".")
          .reduce((node, part) => node?.[part], MESSAGES[locale]);
        expect(typeof value, `${locale}:${key} must be a string`).toBe(
          "string",
        );
        expect(
          value.trim().length,
          `${locale}:${key} must not be blank`,
        ).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the neutral appeal state free of any hint that an account exists", () => {
    // The private state is the one place where wording is a security property: it
    // must not say "your account", "suspended", or name a person. Only the
    // grant-gated strings may mention suspension.
    const neutral = [
      "appeal.privateBody",
      "appeal.invalidLink",
      "appeal.continueHint",
    ];
    for (const locale of LOCALES) {
      for (const key of neutral) {
        const value = translate(locale, key).toLowerCase();
        expect(value).not.toMatch(/suspended|suspendu|موقوف/);
        expect(value).not.toMatch(/your account|votre compte|حسابك/);
      }
    }
  });
});
