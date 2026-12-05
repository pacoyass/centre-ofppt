"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

const ThemeContext = createContext(undefined);

const STORAGE_KEY = "theme";
const COOKIE_KEY = "theme";
const THEMES = ["light", "dark", "system"];

function getCookie(name) {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? match[2] : null;
}

function setCookie(name, value) {
  // biome-ignore lint/suspicious/noDocumentCookie: required for SSR theme flash prevention
  document.cookie = `${name}=${value}; path=/; max-age=31536000; SameSite=Lax`;
}

function getSystemTheme() {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function _resolveTheme(theme) {
  return theme === "system" ? getSystemTheme() : theme;
}

function getStoredTheme(defaultTheme) {
  const fromCookie = getCookie(COOKIE_KEY);
  if (fromCookie && THEMES.includes(fromCookie)) return fromCookie;
  try {
    const fromLs = localStorage.getItem(STORAGE_KEY);
    if (fromLs && THEMES.includes(fromLs)) return fromLs;
  } catch {}
  return defaultTheme;
}

export function ThemeProvider({
  children,
  defaultTheme = "system",
  enableSystem = true,
}) {
  const [theme, setThemeState] = useState(defaultTheme);

  const applyTheme = useCallback((raw) => {
    const resolved = raw === "system" ? getSystemTheme() : raw;
    document.documentElement.classList.remove("light", "dark");
    document.documentElement.classList.add(resolved);
  }, []);

  const setTheme = useCallback(
    (raw) => {
      setThemeState(raw);
      try {
        localStorage.setItem(STORAGE_KEY, raw);
      } catch {}
      setCookie(COOKIE_KEY, raw);
      applyTheme(raw);
    },
    [applyTheme],
  );

  useEffect(() => {
    const initial = getStoredTheme(defaultTheme);
    setThemeState(initial);
    applyTheme(initial);
  }, [defaultTheme, applyTheme]);

  useEffect(() => {
    if (!enableSystem) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => {
      if (theme === "system") applyTheme("system");
    };
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [theme, enableSystem, applyTheme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
