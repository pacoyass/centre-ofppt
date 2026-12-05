import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Roadmap item 1.6 — the Decimal DTO.
 *
 * The contract being honoured is the one Roadmap item 1.4 published in
 * `backend/src/core/utils/serialize.js`: fixed 2 dp strings, `null`/`undefined`
 * passed through unchanged, and no value ever routed through floating point.
 * Rounding is owned by the backend, so these tests assert that the frontend
 * boundary preserves values exactly and refuses anything else rather than
 * inventing a second policy.
 */

vi.mock("server-only", () => ({}));

import {
  DECIMAL_PLACES,
  DECIMAL_STRING_PATTERN,
  isDecimalString,
  mapToDecimalDTO,
} from "@/data-access/dto/decimal";

const source = () =>
  readFileSync(
    path.resolve(import.meta.dirname, "..", "../data-access/dto/decimal.js"),
    "utf8",
  );

const codeOnly = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");

describe("published form", () => {
  it("fixes the contract at two decimal places", () => {
    expect(DECIMAL_PLACES).toBe(2);
  });

  it.each([
    "12.50",
    "0.00",
    "-3.75",
    "1.01",
    "2.68",
    "99999999999999.99",
    "-0.01",
  ])("accepts the canonical form %s", (value) => {
    expect(isDecimalString(value)).toBe(true);
  });

  it.each([
    ["one decimal place", "12.5"],
    ["three decimal places", "12.345"],
    ["no decimal places", "12"],
    ["a trailing point", "12."],
    ["a bare point", "."],
    ["a leading-dot form", ".50"],
    ["superfluous leading zeros", "007.50"],
    ["a signed positive", "+12.50"],
    ["exponent notation", "1.25e2"],
    ["a comma separator", "12,50"],
    ["an empty string", ""],
    ["whitespace padding", " 12.50 "],
    ["words", "twelve"],
  ])("rejects %s", (_label, value) => {
    expect(isDecimalString(value)).toBe(false);
  });

  it.each([
    ["a number", 12.5],
    ["an integer", 12],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a boolean", true],
    ["an object", {}],
    ["an array", []],
    ["a Date", new Date("2026-11-10T09:00:00.000Z")],
    ["undefined", undefined],
    ["null", null],
  ])("does not treat %s as a decimal string", (_label, value) => {
    expect(isDecimalString(value)).toBe(false);
  });
});

describe("exact preservation", () => {
  it.each([
    "12.50",
    "0.00",
    "0.10",
    "100.00",
    "-3.75",
    "99999999999999.99",
    "1.01",
    "2.68",
  ])("returns %s unchanged", (value) => {
    expect(mapToDecimalDTO(value)).toBe(value);
  });

  it("preserves trailing zeros instead of dropping them", () => {
    expect(mapToDecimalDTO("12.50")).toBe("12.50");
    expect(mapToDecimalDTO("12.50")).not.toBe("12.5");
    expect(mapToDecimalDTO("0.00")).toBe("0.00");
    expect(mapToDecimalDTO("0.00")).not.toBe("0");
  });

  it("preserves precision a float cannot hold", () => {
    // 2^53 + 1: not representable as a double, so the float route loses it.
    const big = "9007199254740993.99";

    expect(mapToDecimalDTO(big)).toBe(big);
    expect(String(Number(big))).not.toBe(big);
  });

  it("keeps a small value exact", () => {
    expect(mapToDecimalDTO("0.07")).toBe("0.07");
    expect(mapToDecimalDTO("0.07")).not.toBe("0.07000000000000001");
  });
});

describe("nullable values", () => {
  it("passes null through as null", () => {
    expect(mapToDecimalDTO(null)).toBeNull();
  });

  it("passes undefined through as undefined", () => {
    expect(mapToDecimalDTO(undefined)).toBeUndefined();
  });

  it("never turns null into zero", () => {
    const result = mapToDecimalDTO(null);

    expect(result).not.toBe("0.00");
    expect(result).not.toBe(0);
    expect(result).not.toBe("0");
  });

  it("never turns a missing value into zero", () => {
    const result = mapToDecimalDTO(undefined);

    expect(result).not.toBe("0.00");
    expect(Number.isNaN(Number(result))).toBe(true);
  });

  it("still returns a genuine zero as zero", () => {
    expect(mapToDecimalDTO("0.00")).toBe("0.00");
  });
});

describe("invalid input", () => {
  it("refuses a number rather than converting it", () => {
    expect(() => mapToDecimalDTO(12.5)).toThrow(TypeError);
    expect(() => mapToDecimalDTO(12.5)).toThrow("fixed 2 dp decimal string");
  });

  it("refuses an integer rather than padding it", () => {
    expect(() => mapToDecimalDTO(12)).toThrow(TypeError);
  });

  it("describes the offending type", () => {
    expect(() => mapToDecimalDTO(new Date())).toThrow("a Date object");
    expect(() => mapToDecimalDTO([])).toThrow("an array");
    expect(() => mapToDecimalDTO(true)).toThrow("a boolean");
  });

  it("refuses a non-canonical string rather than repairing it", () => {
    expect(() => mapToDecimalDTO("12.5")).toThrow(RangeError);
    expect(() => mapToDecimalDTO("12.5")).toThrow("fixed 2 dp decimal string");
  });

  it("refuses a higher-precision string rather than rounding it", () => {
    expect(() => mapToDecimalDTO("12.345")).toThrow(RangeError);
    expect(() => mapToDecimalDTO("1.005")).toThrow(RangeError);
    expect(() => mapToDecimalDTO("2.675")).toThrow(RangeError);
  });

  it("refuses NaN and Infinity", () => {
    expect(() => mapToDecimalDTO(Number.NaN)).toThrow(TypeError);
    expect(() => mapToDecimalDTO(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });

  it("refuses an empty string", () => {
    expect(() => mapToDecimalDTO("")).toThrow(RangeError);
  });
});

describe("no competing arithmetic", () => {
  it("exposes the pattern rather than rounding helpers", () => {
    expect(DECIMAL_STRING_PATTERN.test("12.50")).toBe(true);
    expect(DECIMAL_STRING_PATTERN.test("12.345")).toBe(false);
  });

  it("contains no floating-point or rounding call in its code", () => {
    const code = codeOnly(source());

    expect(code).not.toMatch(/parseFloat|parseInt/);
    expect(code).not.toMatch(/Number\(/);
    expect(code).not.toMatch(/toFixed|Math\./);
  });

  it("does not re-implement the backend's half-up rounding", () => {
    // Roadmap 1.4 owns `roundHalfUp2`; a copy here would be a rival policy.
    expect(codeOnly(source())).not.toMatch(/ROUND_HALF_UP|roundHalfUp2/);
  });

  it("declares the server-only import required of every DTO module", () => {
    expect(source()).toMatch(/^import "server-only";/m);
  });
});
