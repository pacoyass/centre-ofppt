"use client";

import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * useEffectEvent (Experimental React 19 pattern)
 * Used to extract non-reactive logic from an Effect.
 * It provides a stable function reference that always has access to the latest values
 * but doesn't trigger the effect to re-run when its identity changes.
 */
export function useEffectEvent(handler) {
  const handlerRef = useRef(handler);

  useLayoutEffect(() => {
    handlerRef.current = handler;
  });

  return useCallback((...args) => {
    const fn = handlerRef.current;
    return fn(...args);
  }, []);
}
