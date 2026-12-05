import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "@/components/theme-provider";
import { ModeToggle } from "@/components/theme-toggle";

// ModeToggle is mounted alongside the provider in these tests: the defect they
// guard against lived in the interaction between the two, so testing either in
// isolation cannot reproduce it.
vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      get: (_target, prop) =>
        React.forwardRef((props, ref) => {
          const {
            whileHover,
            whileTap,
            initial,
            animate,
            exit,
            transition,
            layoutId,
            ...rest
          } = props;
          return React.createElement(prop, { ...rest, ref });
        }),
    },
  ),
  AnimatePresence: ({ children }) => children,
}));

vi.mock("lucide-react", () => ({
  Sun: ({ className }) =>
    React.createElement("svg", { "data-testid": "icon-Sun", className }),
  Moon: ({ className }) =>
    React.createElement("svg", { "data-testid": "icon-Moon", className }),
  Monitor: ({ className }) =>
    React.createElement("svg", { "data-testid": "icon-Monitor", className }),
}));

let storage;

let prefersDark = false;

function Consumer() {
  const { theme, setTheme } = useTheme();
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <button type="button" onClick={() => setTheme("dark")}>
        Set dark
      </button>
      <button type="button" onClick={() => setTheme("light")}>
        Set light
      </button>
    </div>
  );
}

function readCookie() {
  const match = document.cookie.match(/(?:^|;\s*)theme=([^;]*)/);
  return match ? match[1] : null;
}

function reset() {
  document.documentElement.classList.remove("light", "dark");
  // biome-ignore lint/suspicious/noDocumentCookie: test fixture mirrors the provider contract
  document.cookie = "theme=; Max-Age=0; path=/";
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
  });
}

beforeEach(() => {
  prefersDark = false;
  reset();
  // jsdom does not implement matchMedia; the provider and the transition helper
  // both require it, including for the reduced-motion check.
  window.matchMedia = vi.fn().mockImplementation((query) => ({
    matches: query.includes("prefers-color-scheme: dark") ? prefersDark : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  document.documentElement.classList.remove("light", "dark");
  vi.unstubAllGlobals();
});

/** Mirrors a reload: the stores are seeded first, then the app mounts. */
function mountWith({ cookie, stored }) {
  if (cookie) {
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture mirrors the provider contract
    document.cookie = `theme=${cookie}; path=/`;
  }
  if (stored) localStorage.setItem("theme", stored);

  return render(
    <ThemeProvider defaultTheme="system">
      <Consumer />
      <ModeToggle />
    </ThemeProvider>,
  );
}

describe("theme persistence", () => {
  it("applies the theme and persists it to cookie and localStorage", async () => {
    render(
      <ThemeProvider defaultTheme="system">
        <Consumer />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Set dark" }));

    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(true),
    );
    expect(document.cookie).toContain("theme=dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });

  it("restores the stored theme on mount", async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: test fixture mirrors the provider contract
    document.cookie = "theme=light; path=/";

    render(
      <ThemeProvider defaultTheme="system">
        <Consumer />
      </ThemeProvider>,
    );

    await waitFor(() =>
      expect(document.documentElement.classList.contains("light")).toBe(true),
    );
    expect(screen.getByTestId("theme")).toHaveTextContent("light");
  });

  it("dark survives reload", async () => {
    mountWith({ cookie: "dark", stored: "dark" });

    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(true),
    );
    expect(readCookie()).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });

  it("light survives reload", async () => {
    mountWith({ cookie: "light", stored: "light" });

    await waitFor(() =>
      expect(document.documentElement.classList.contains("light")).toBe(true),
    );
    expect(readCookie()).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
    expect(screen.getByTestId("theme")).toHaveTextContent("light");
  });

  it("system remains system", async () => {
    prefersDark = false;
    mountWith({ cookie: "system", stored: "system" });

    // "system" is a preference, not a resolved value: the store keeps the word
    // and only the applied class follows the OS.
    await waitFor(() =>
      expect(document.documentElement.classList.contains("light")).toBe(true),
    );
    expect(readCookie()).toBe("system");
    expect(localStorage.getItem("theme")).toBe("system");
    expect(screen.getByTestId("theme")).toHaveTextContent("system");
  });

  it("initial mount does not overwrite a stored explicit preference", async () => {
    mountWith({ cookie: "dark", stored: "dark" });

    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(true),
    );

    // The mount effect of ModeToggle used to write the initial context value
    // ("system") into the cookie before the provider read it, destroying the
    // user's choice. Both stores must be intact after mount.
    expect(readCookie()).toBe("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });

  it("a deliberate user selection updates persistence", async () => {
    render(
      <ThemeProvider defaultTheme="system">
        <Consumer />
        <ModeToggle />
      </ThemeProvider>,
    );

    await waitFor(() =>
      expect(screen.getByLabelText("Switch to Dark mode")).toBeDefined(),
    );
    fireEvent.click(screen.getByLabelText("Switch to Dark mode"));

    await waitFor(() => expect(readCookie()).toBe("dark"));
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
  });
});
