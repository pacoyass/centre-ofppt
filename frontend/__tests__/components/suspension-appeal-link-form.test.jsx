import { render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/actions/auth", () => ({
  confirmSuspensionAppealLinkAction: vi.fn(),
  inspectSuspensionAppealLinkAction: vi.fn(),
}));

import { SuspensionAppealLinkForm } from "@/components/auth/SuspensionAppealLinkForm";

describe("SuspensionAppealLinkForm", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/appeal");
  });

  it("does not reveal account or suspension information without an email fragment", async () => {
    render(<SuspensionAppealLinkForm />);

    expect(
      await screen.findByText(/private link is invalid or has expired/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/suspended|account appeal/i)).toBeNull();
  });

  it("reads the opaque token from the fragment and removes it from the address bar", async () => {
    window.history.replaceState(null, "", "/appeal#token=mail-link-secret");
    render(<SuspensionAppealLinkForm />);

    const hiddenToken = await waitFor(() => {
      const input = document.querySelector('input[name="token"]');
      expect(input).toBeInTheDocument();
      return input;
    });

    expect(hiddenToken).toHaveValue("mail-link-secret");
    expect(window.location.href).toBe("http://localhost:3000/appeal");
    expect(
      screen.getByRole("button", { name: "Check private link" }),
    ).toBeInTheDocument();
  });

  /**
   * The development-only regression that made every freshly mailed link look
   * dead.
   *
   * `next dev` runs React StrictMode, which invokes an effect, its cleanup, then
   * the effect again on the same instance. The first pass strips the fragment
   * from the address bar, so a second pass that re-read the hash found nothing,
   * set the token to `""`, and rendered "invalid or expired" for a link that had
   * just been sent. Rendering once — what the tests above do — cannot see it.
   */
  it("keeps the token when StrictMode runs the capture effect twice", async () => {
    window.history.replaceState(null, "", "/appeal#token=strict-mode-secret");

    render(
      <StrictMode>
        <SuspensionAppealLinkForm />
      </StrictMode>,
    );

    const hiddenToken = await waitFor(() => {
      const input = document.querySelector('input[name="token"]');
      expect(input).toBeInTheDocument();
      return input;
    });

    expect(hiddenToken).toHaveValue("strict-mode-secret");
    expect(
      screen.queryByText(/private link is invalid or has expired/i),
    ).toBeNull();
  });
});
