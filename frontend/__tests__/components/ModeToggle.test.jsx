import { render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../components/theme-provider";
import { ModeToggle } from "../../components/theme-toggle";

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

vi.mock("@/lib/theme-transition", () => ({
  applyThemeTransition: vi.fn(),
}));

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  const store = {};
  Object.defineProperty(window, "localStorage", {
    value: {
      getItem: vi.fn((key) => store[key] || null),
      setItem: vi.fn((key, value) => {
        store[key] = value;
      }),
      removeItem: vi.fn((key) => {
        delete store[key];
      }),
    },
    writable: true,
  });
});

describe("ModeToggle Component", () => {
  it("renders without crashing", () => {
    render(
      React.createElement(ThemeProvider, null, React.createElement(ModeToggle)),
    );
    expect(screen.getByLabelText("Switch to Light mode")).toBeDefined();
  });
});
