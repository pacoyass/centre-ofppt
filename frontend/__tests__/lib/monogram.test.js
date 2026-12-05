import { describe, expect, it } from "vitest";

import { monogramInitial } from "@/lib/monogram";

describe("monogramInitial", () => {
  it("uses the first letter of the display name", () => {
    expect(monogramInitial("Regular User", "user@example.com")).toBe("R");
  });

  it("falls back to the email when the name is an empty string", () => {
    // Regression: invitation-created accounts come back with name "", and
    // `("" ?? email).charAt(0)` yielded "" — an empty avatar circle.
    expect(monogramInitial("", "pacoyasix@gmail.com")).toBe("P");
  });

  it("falls back to the email when the name is whitespace only", () => {
    expect(monogramInitial("   ", "admin@example.com")).toBe("A");
  });

  it("falls back to the email when the name is null or missing", () => {
    expect(monogramInitial(null, "superadmin@example.com")).toBe("S");
    expect(monogramInitial(undefined, "superadmin@example.com")).toBe("S");
  });

  it("uses the fallback glyph when neither source has a character", () => {
    expect(monogramInitial("", "")).toBe("?");
    expect(monogramInitial(null, null)).toBe("?");
    expect(monogramInitial(undefined, undefined, "U")).toBe("U");
  });

  it("ignores non-string values instead of throwing", () => {
    expect(monogramInitial(42, "user@example.com")).toBe("U");
    expect(monogramInitial({}, null, "?")).toBe("?");
  });

  it("uppercases and trims before taking the glyph", () => {
    expect(monogramInitial("  omar", null)).toBe("O");
    expect(monogramInitial("éCLIPSE", null)).toBe("É");
  });
});
