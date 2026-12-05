// lib/theme-transitions.js

/**
 * Apply a theme change with a visual transition effect
 * @param {Object} options
 * @param {Function} options.setTheme - Function to set the theme
 * @param {string} options.value - Theme value to set
 * @param {React.MouseEvent} [options.event] - Mouse event for cursor-based animations
 * @param {string} [options.style="circle-center"] - Animation style
 * @param {number} [options.duration=500] - Animation duration in milliseconds
 
* 
 * Available styles:
 * - "circle-center" - Circle from center
 * - "circle-cursor" - Circle from cursor
 * - "slide-left" - Slide from left
 * - "slide-right" - Slide from right
 * - "slide-top" - Slide from top
 * - "slide-bottom" - Slide from bottom
 * - "split-vertical" - Split from center vertically
 * - "split-horizontal" - Split from center horizontally
 * - "corners" - Expand from all 4 corners
 * - "diagonal-left" - Diagonal wipe from top-left
 * - "diagonal-right" - Diagonal wipe from top-right
 * - "zoom-in" - Zoom in from center
 * - "zoom-out" - Zoom out from center
 * - "fade" - Simple fade
 * - "none" - No animation
 */
export function applyThemeTransition({
  setTheme,
  value,
  event,
  style = "circle-center",
  duration = 500,
}) {
  // Check if browser supports View Transitions API
  // Also respect user's motion preferences
  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  if (!document.startViewTransition || prefersReducedMotion) {
    setTheme(value);
    return;
  }

  // Start the view transition
  const transition = document.startViewTransition(() => {
    // Our theme CSS uses: :root = dark, .light = light, .dark = dark
    // Both classes must be managed together to ensure CSS variables activate.
    if (value === "dark") {
      document.documentElement.classList.add("dark");
      document.documentElement.classList.remove("light");
    } else if (value === "light") {
      document.documentElement.classList.add("light");
      document.documentElement.classList.remove("dark");
    } else if (value === "system") {
      const isDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      document.documentElement.classList.toggle("dark", isDark);
      document.documentElement.classList.toggle("light", !isDark);
    }

    setTheme(value);
  });

  // Apply animation based on style
  transition.ready.then(() => {
    let animation;

    switch (style) {
      case "circle-center":
        animation = getCircleCenterAnimation(duration);
        break;

      case "circle-cursor":
        animation = getCircleCursorAnimation(event, duration);
        break;

      case "slide-left":
        animation = getSlideLeftAnimation(duration);
        break;

      case "slide-right":
        animation = getSlideRightAnimation(duration);
        break;

      case "slide-top":
        animation = getSlideTopAnimation(duration);
        break;

      case "slide-bottom":
        animation = getSlideBottomAnimation(duration);
        break;

      case "split-vertical":
        animation = getSplitVerticalAnimation(duration);
        break;

      case "split-horizontal":
        animation = getSplitHorizontalAnimation(duration);
        break;

      case "corners":
        animation = getCornersAnimation(duration);
        break;

      case "diagonal-left":
        animation = getDiagonalLeftAnimation(duration);
        break;

      case "diagonal-right":
        animation = getDiagonalRightAnimation(duration);
        break;

      case "zoom-in":
        animation = getZoomInAnimation(duration);
        break;

      case "zoom-out":
        animation = getZoomOutAnimation(duration);
        break;

      case "fade":
        animation = getFadeAnimation(duration);
        break;
      default:
        return; // No animation
    }

    if (animation) {
      document.documentElement.animate(animation.keyframes, {
        duration: animation.duration,
        easing: animation.easing,
        pseudoElement: animation.pseudoElement,
      });
    }
  });
}

// ==================== ANIMATIONS ====================

// 1. Circle expanding from center of viewport
function getCircleCenterAnimation(duration) {
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2;
  const endRadius = Math.hypot(window.innerWidth / 2, window.innerHeight / 2);

  return {
    keyframes: {
      clipPath: [
        `circle(0px at ${x}px ${y}px)`,
        `circle(${endRadius}px at ${x}px ${y}px)`,
      ],
    },
    duration,
    easing: "ease-in-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 2. Circle expanding from cursor position
function getCircleCursorAnimation(event, duration) {
  if (!event) {
    return getCircleCenterAnimation(duration);
  }

  const x = event.clientX;
  const y = event.clientY;
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y),
  );

  return {
    keyframes: {
      clipPath: [
        `circle(0px at ${x}px ${y}px)`,
        `circle(${endRadius}px at ${x}px ${y}px)`,
      ],
    },
    duration,
    easing: "ease-in-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 3. Slide in from left
function getSlideLeftAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(0 100% 0 0)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 4. Slide in from right
function getSlideRightAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(0 0 0 100%)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 5. Slide in from top
function getSlideTopAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(0 0 100% 0)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 6. Slide in from bottom
function getSlideBottomAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(100% 0 0 0)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 7. Split vertical - reveals from center outward (left and right)
function getSplitVerticalAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(0 50% 0 50%)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 8. Split horizontal - reveals from center outward (top and bottom)
function getSplitHorizontalAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["inset(50% 0 50% 0)", "inset(0 0 0 0)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 9. Corners - expand from all 4 corners
function getCornersAnimation(duration) {
  return {
    keyframes: {
      clipPath: [
        "polygon(0 0, 0 0, 50% 50%, 100% 0, 100% 0, 50% 50%, 100% 100%, 100% 100%, 50% 50%, 0 100%, 0 100%, 50% 50%)",
        "polygon(0 0, 100% 0, 50% 50%, 100% 0, 100% 100%, 50% 50%, 100% 100%, 0 100%, 50% 50%, 0 100%, 0 0, 50% 50%)",
      ],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 10. Diagonal wipe from top-left to bottom-right
function getDiagonalLeftAnimation(duration) {
  return {
    keyframes: {
      clipPath: [
        // Start: tiny 10x10 square at top-left
        "polygon(0% 0%, 1% 0%, 1% 1%, 0% 1%)",

        // Medium: corner moves diagonally (25% → 25%)
        "polygon(0% 0%, 25% 0%, 25% 25%, 0% 25%)",

        // Large: corner still exactly on diagonal (60% → 60%)
        "polygon(0% 0%, 60% 0%, 60% 60%, 0% 60%)",

        // Almost full (85% → 85%)
        "polygon(0% 0%, 85% 0%, 85% 85%, 0% 85%)",

        // Full screen
        "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)",
      ],
    },
    duration,
    easing: "linear",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 11. Diagonal wipe from top-right to bottom-left
function getDiagonalRightAnimation(duration) {
  return {
    keyframes: {
      clipPath: [
        // Tiny square at top-right (1% size)
        "polygon(99% 0%, 100% 0%, 100% 1%, 99% 1%)",

        // Medium: corner moves diagonally (75% → 25%)
        "polygon(75% 0%, 100% 0%, 100% 25%, 75% 25%)",

        // Large: corner moves further diagonally (40% → 60%)
        "polygon(40% 0%, 100% 0%, 100% 60%, 40% 60%)",

        // Nearly full (15% → 85%)
        "polygon(15% 0%, 100% 0%, 100% 85%, 15% 85%)",

        // Full screen
        "polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)",
      ],
    },
    duration,
    easing: "linear",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 12. Zoom in from center (small to full)
function getZoomInAnimation(duration) {
  return {
    keyframes: {
      clipPath: ["circle(0% at 50% 50%)", "circle(75% at 50% 50%)"],
    },
    duration,
    easing: "ease-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 13. Zoom out - old background shrinks away while new appears underneath
function getZoomOutAnimation(duration) {
  // Animate the OLD background shrinking
  document.documentElement.animate(
    {
      clipPath: ["circle(75% at 50% 50%)", "circle(0% at 50% 50%)"],
    },
    {
      duration: duration,
      easing: "ease-in",
      pseudoElement: "::view-transition-old(root-background)",
    },
  );

  // Return animation for the NEW background (just fade in)
  return {
    keyframes: {
      opacity: [0, 1],
    },
    duration,
    easing: "ease-in",
    pseudoElement: "::view-transition-new(root-background)",
  };
}

// 14. Fade transition
function getFadeAnimation(duration) {
  return {
    keyframes: {
      opacity: [0, 1],
    },
    duration,
    easing: "ease-in-out",
    pseudoElement: "::view-transition-new(root-background)",
  };
}
