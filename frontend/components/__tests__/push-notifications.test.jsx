import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The disable path has two halves that must both happen, and neither one alone
 * leaves a consistent system:
 *
 * - `subscription.unsubscribe()` alone leaves the backend row in place, so the
 *   server keeps pushing to a dead endpoint and every send fails silently;
 * - the DELETE alone leaves the browser subscribed while the UI says otherwise.
 *
 * This suite pins both, plus the local state reset, against the real component.
 */
const disableCalls = vi.hoisted(() => []);

vi.mock("@/actions/auth", () => ({
  subscribePushAction: vi.fn(),
  disablePushAction: vi.fn(async (_prevState, endpoint) => {
    disableCalls.push(endpoint);
    return {
      success: true,
      removed: true,
      message: "This device will no longer receive security alerts.",
    };
  }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-token";

function makeSubscription(overrides = {}) {
  return {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "k", auth: "a" } }),
    unsubscribe: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
}

let currentSubscription;

beforeEach(() => {
  disableCalls.length = 0;
  currentSubscription = makeSubscription();

  // The card reads support and permission after mount, so these have to exist
  // before render, not before click.
  window.PushManager = function PushManager() {};
  window.Notification = { permission: "granted", requestPermission: vi.fn() };
  navigator.serviceWorker = {
    getRegistration: vi.fn().mockResolvedValue({
      pushManager: { getSubscription: () => currentSubscription },
    }),
    register: vi.fn(),
    ready: Promise.resolve(),
  };
});

describe("PushNotificationsCard — disabling", () => {
  it("unsubscribes in the browser, deletes on the server, and clears state", async () => {
    const { PushNotificationsCard } = await import(
      "../dashboard/PushNotificationsCard.jsx"
    );

    render(<PushNotificationsCard />);

    const disableButton = await screen.findByRole("button", {
      name: /disable/i,
    });
    expect(await screen.findByText("Enabled")).toBeTruthy();

    fireEvent.click(disableButton);

    // 1. the browser subscription is released
    expect(currentSubscription.unsubscribe).toHaveBeenCalledTimes(1);

    // 2. the server row is deleted, identified by the endpoint captured before
    //    `unsubscribe()` invalidated nothing we depend on
    await waitFor(() => expect(disableCalls).toEqual([ENDPOINT]));

    // 3. local state flips back to the not-subscribed presentation
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /enable/i })).toBeTruthy(),
    );
    expect(screen.queryByText("Enabled")).toBeNull();
  });

  it("does not claim a disable when the browser refuses to unsubscribe", async () => {
    currentSubscription = makeSubscription({
      unsubscribe: vi.fn().mockResolvedValue(false),
    });

    const { PushNotificationsCard } = await import(
      "../dashboard/PushNotificationsCard.jsx"
    );

    render(<PushNotificationsCard />);

    const disableButton = await screen.findByRole("button", {
      name: /disable/i,
    });
    fireEvent.click(disableButton);

    // The device is still subscribed, so the server row must stay too.
    await waitFor(() =>
      expect(currentSubscription.unsubscribe).toHaveBeenCalled(),
    );
    expect(disableCalls).toEqual([]);
    expect(screen.getByText("Enabled")).toBeTruthy();
  });
});
