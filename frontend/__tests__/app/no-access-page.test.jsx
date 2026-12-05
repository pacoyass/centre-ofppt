import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `/no-access` has to be reachable by an account the frontend cannot route, so
 * the property that matters is behavioural: it must render without a role and
 * must not redirect anywhere that could send the account back to itself.
 *
 * `unknown-role-routing.test.js` pins the routing contract and the page's
 * structure at the source; this renders the component, which is where a role
 * gate or a stray redirect would actually bite.
 */
const mocks = vi.hoisted(() => ({
  redirect: vi.fn(),
  fetchUser: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

vi.mock("@/actions/auth-queries", () => ({ fetchUser: mocks.fetchUser }));

const NoAccessPage = (await import("@/app/no-access/page")).default;

const ACCOUNT_WITHOUT_KNOWN_ROLE = { id: "u1", roles: ["AUDITOR"] };

beforeEach(() => {
  mocks.redirect.mockReset();
  mocks.fetchUser.mockReset();
});

describe("/no-access", () => {
  it("renders for a signed-in account that holds no recognised role", async () => {
    mocks.fetchUser.mockResolvedValue(ACCOUNT_WITHOUT_KNOWN_ROLE);

    const element = await NoAccessPage();

    expect(mocks.redirect).not.toHaveBeenCalled();
    render(element);
    expect(
      screen.getByRole("heading", { name: /no workspace available/i }),
    ).toBeTruthy();
  });

  it("renders for an account with an empty role set", async () => {
    mocks.fetchUser.mockResolvedValue({ id: "u2", roles: [] });

    const element = await NoAccessPage();

    expect(mocks.redirect).not.toHaveBeenCalled();
    render(element);
    expect(
      screen.getByRole("heading", { name: /no workspace available/i }),
    ).toBeTruthy();
  });

  it("never redirects to itself or back to a role-gated page", async () => {
    const accounts = [
      ACCOUNT_WITHOUT_KNOWN_ROLE,
      { id: "u2", roles: [] },
      { id: "u3", roles: [{ id: "r1", name: "AUDITOR" }] },
    ];

    for (const user of accounts) {
      mocks.redirect.mockReset();
      mocks.fetchUser.mockResolvedValue(user);

      await NoAccessPage();

      for (const [target] of mocks.redirect.mock.calls) {
        expect(target).not.toBe("/no-access");
        expect(target).not.toBe("/account");
        expect(target).not.toBe("/account/security");
      }
    }
  });

  it("still sends a visitor with no session to sign in", async () => {
    mocks.fetchUser.mockResolvedValue(null);

    await NoAccessPage();

    expect(mocks.redirect).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).toHaveBeenCalledWith("/auth/login");
  });
});
