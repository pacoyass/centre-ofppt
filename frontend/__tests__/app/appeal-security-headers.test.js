import { describe, expect, it, vi } from "vitest";

vi.mock("@sentry/nextjs/config", () => ({
  withSentryConfig: (config) => config,
}));

const { default: config } = await import("../../next.config.mjs");

describe("/appeal response security headers", () => {
  it("sets no-store and no-referrer on the private appeal page", async () => {
    const rules = await config.headers();
    const rule = rules.find(({ source }) => source === "/appeal");

    expect(rule.headers).toEqual(
      expect.arrayContaining([
        { key: "Cache-Control", value: "private, no-store, max-age=0" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ]),
    );
  });
});
