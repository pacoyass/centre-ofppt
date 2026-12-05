"use client";

import { useCheckSession } from "../../hooks/use-check-session";

/**
 * SessionCheck Component
 * Injected into the Root Layout to maintain session parity across client transitions.
 */
export function SessionCheck() {
  useCheckSession();
  return null;
}
