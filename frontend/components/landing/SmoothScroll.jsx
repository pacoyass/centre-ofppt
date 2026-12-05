"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ReactLenis, useLenis } from "lenis/react";
import { useEffect } from "react";

/**
 * `gsap.registerPlugin(ScrollTrigger)` probes `window.matchMedia` the moment it
 * runs, so it cannot live at module scope: importing this file in a non-browser
 * environment (jsdom, or any SSR evaluation) would throw before a component ever
 * rendered. Registration happens in the connector effect instead, and only where
 * the browser API actually exists.
 */
let registered = false;

function registerScrollTrigger() {
  if (registered) return true;
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  gsap.registerPlugin(ScrollTrigger);
  registered = true;
  return true;
}

function LenisGSAPConnector() {
  const lenis = useLenis();

  useEffect(() => {
    if (!lenis) return;
    if (!registerScrollTrigger()) return;

    lenis.on("scroll", ScrollTrigger.update);
    const update = (time) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(update);
    gsap.ticker.lagSmoothing(0);
    return () => {
      gsap.ticker.remove(update);
      lenis.off("scroll", ScrollTrigger.update);
    };
  }, [lenis]);

  return null;
}

export function SmoothScroll({ children }) {
  // Lenis reads `window.matchMedia` while constructing its instance. In an
  // environment that lacks it (jsdom, where the layout tests mount this page)
  // there is no scrolling to smooth anyway, so the children render untouched and
  // the browser keeps its native scroll.
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia !== "function"
  ) {
    return children;
  }

  return (
    <ReactLenis
      root
      options={{
        lerp: 0.075,
        duration: 1.5,
        smoothWheel: true,
        wheelMultiplier: 0.8,
        touchMultiplier: 1.5,
      }}
    >
      <LenisGSAPConnector />
      {children}
    </ReactLenis>
  );
}
