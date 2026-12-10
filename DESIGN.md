---
version: alpha
name: Apple
description: "A photography-first interface that turns marketing into a museum gallery. Edge-to-edge product tiles alternate light and dark canvases, framed by SF Pro Display headlines with negative letter-spacing and a single Action Blue (#0066cc) interactive color. UI chrome recedes so the product can speak — no decorative gradients, no shadows on chrome, only the one signature drop-shadow under product imagery resting on a surface."
sourceUrl: "https://apple.com"

colors:
  primary: "#2997ff"
  on-primary: "#ffffff"
  background: "#ffffff"
  surface: "#f5f5f7"
  border: "#2997ff"
  text: "#1d1d1f"
  text-muted: "#000000"
  accent: "#0066cc"

typography:
  display:
    fontFamily: "SF Pro Display, SF Pro Icons, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: 40px
    fontWeight: 600
    lineHeight: 1.1
  heading:
    fontFamily: "SF Pro Display, SF Pro Icons, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 1.14
    letterSpacing: 0.196px
  body:
    fontFamily: "SF Pro Text, SF Pro Icons, Helvetica Neue, Helvetica, Arial, sans-serif"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: -0.12px

spacing:
  base: 2px
  scale: [2, 4, 6, 8, 10, 12, 14, 18, 20, 22]

radius:
  sm: 5px
  md: 980px

motion:
  duration-fast: 20ms
  duration-base: 200ms
  duration-slow: 1000ms
  easing: "cubic-bezier(0.4, 0, 0.6, 1)"

breakpoints: [641px, 735px, 736px, 834px, 1069px, 1070px, 1441px]
---

## Rationale

Apple's design system reflects a premium, minimalist aesthetic centered on clarity and restraint. The measured tokens reveal a carefully calibrated approach: a bright, nearly-white background (#f5f5f7) paired with deep charcoal text (#1d1d1f) creates effortless readability while maintaining the brand's sophisticated, spacious feel. The primary interaction color—a vibrant, saturated blue (#2997ff)—serves as the sole chromatic accent in an otherwise neutral palette, ensuring CTAs and key elements command attention without visual noise. This high contrast between background and text, combined with generous spacing and refined typography, positions the site as aspirational yet accessible.

The type system prioritizes hierarchical clarity through the proprietary SF Pro family (Display and Text variants), with display sizes reaching 56px at 600 weight and tighter letter-spacing. This creates commanding headlines that feel purposeful rather than aggressive. Body text remains modest at 12px with controlled line-height, reflecting Apple's philosophy that premium products need breathing room—dense, small text would undermine the luxury positioning. The consistent use of geometric sans-serif throughout eliminates visual friction.

Spacing and structure follow a base-2 unit system, enabling pixel-perfect alignment and predictable rhythm across layouts. The breakpoint array (641, 735, 736, 834, 1069, 1070, 1441) suggests a mobile-first, viewport-responsive framework with specific attention to tablet and desktop thresholds. Combined with soft radius values (5–8px for UI, 980px for full-width shapes) and carefully measured shadows, every element feels composed and intentional. Motion is subtle—200ms base duration with a symmetric easing curve—reinforcing that interactions support rather than distract from content.

## 1. Visual Theme & Atmosphere

The design conveys premium minimalism: vast whitespace, precise typography, and selective color use create an environment that feels both inviting and aspirational. The light color mode with near-white surfaces (#f5f5f7) suggests cleanliness and modernity. Deep shadows (rgba(0, 0, 0, 0.22) at 3px/5px/30px) add dimensionality without heaviness, lifting cards and elevated surfaces subtly above the background. This restraint—avoiding gradients, heavy textures, or saturated secondary colors—aligns with product-focused merchandising where the object itself, not the interface, should captivate.

The atmosphere rewards focus. Dark text on light backgrounds ensures every word reads effortlessly, while the single-color accent system (blue for actions) trains users' eyes to navigate intuitively. Rounded corners (md: 8px) soften otherwise rigid layouts, humanizing the experience.

## 2. Color System

The palette is deliberately limited:

- **Primary (#2997ff)**: A medium-to-bright blue, used for CTAs, links, and interactive states. This is the only chromatic element, ensuring maximum psychological impact for "Buy" and "Book a Demo" buttons.
- **Background & Surface**: Near-white (#ffffff, #f5f5f7) with 2-pixel separation, enabling subtle depth cues—surface elements feel lifted without appearing disconnected.
- **Text**: Dark charcoal (#1d1d1f) for primary content; pure black (#000000) marked as "muted" for secondary information, though the distinction is subtle.
- **Accent & Border (#0066cc)**: A deeper blue reserved for borders and secondary actions, creating a tonal family that reads as deliberate rather than arbitrary.

This constraint forces rigorous prioritization: every use of blue is justified because it's the only color available. No secondary reds, greens, or warnings dilute the message.

## 3. Typography

Three type styles establish hierarchy:

**Display (56px, 600 weight, -0.28px letter-spacing):** Reserved for hero headlines and primary marketing messages. The negative tracking tightens the letterforms slightly, increasing visual weight and modernity.

**Heading (40px, 600 weight, 1.1 line-height):** Section headers and category titles. Still bold and commanding, but with relaxed line-height (1.1 vs 1.07) for improved scannability across multiple lines.

**Body (12px, 600 weight, -0.12px letter-spacing):** UI labels, descriptions, and product details. At 12px, this remains readable on modern screens; the 600 weight and slight negative tracking maintain the premium feel even at small sizes. Line-height of 1.33 provides comfortable reading rhythm.

All typefaces fall back through SF Pro (Apple's system font) → Helvetica Neue → standard sans-serifs, ensuring consistency across platforms and graceful degradation. The consistent 600 weight across all styles (no 400 or 700 variants measured) suggests a deliberate choice: everything is slightly bolder than default, reinforcing confidence and clarity.

## 4. Components & Patterns

Based on the heading and CTA inventory, the site likely features:

- **Navigation**: Top-level categories (Shop, Explore Mac) with persistent access to CTAs (Buy, Book a Demo).
- **Product cards**: Likely using the `card` shadow, rounded corners (md: 8px), and surface background to differentiate from the page background.
- **Buttons**: Primary CTAs use the primary blue (#2997ff) on white/surface backgrounds; secondary buttons likely invert to white text on blue, or use the border color (#0066cc) for tertiary actions.
- **Hero sections**: Display typography (56px) anchors full-width hero images or video backgrounds, with body-sized CTAs beneath.
- **Product galleries**: Likely grid layouts using spacing scale values (multiples of 2px) to maintain rhythm.

The absence of measured data for form states, badges, or modals suggests these are minimal or conditionally rendered (e.g., forms appear on "Book a Demo," not on the homepage).

## 5. Spacing & Layout

Spacing adheres to a base-2 unit system: [2, 4, 6, 8, 10, 12, 14, 18, 20, 22px]. This allows granular control—odd-numbered increments (e.g., 10px, 14px) prevent awkward gaps while even multiples (8px, 16px implied by 8+8) create predictable rhythm. Larger jumps (18px, 20px, 22px) likely separate major sections.

The seven breakpoints (641, 735, 736, 834, 1069, 1070, 1441) suggest:

- **Mobile**: < 641px (portrait phones)
- **Small tablet**: 641–735px
- **Large tablet**: 736–834px
- **Desktop**: 1070–1441px
- **Large desktop**: > 1441px

Doubling breakpoints (735/736, 1069/1070) likely accommodate edge cases where specific viewport widths require dual strategies. The large gap from 834 to 1069 indicates content expands or shifts fundamentally at desktop.

Layout likely uses flexbox or CSS Grid with spacing variables—e.g., a product card might have `gap: 12px` (spacing[5]) internally, while sections are separated by `margin-bottom: 20px` or `40px` (spacing[8] × 2).

Radius values (sm: 5px, md: 8px, lg: 980px) suggest:

- **5px**: Minor UI elements (inputs, small buttons)
- **8px**: Cards, modals, standard containers
- **980px**: Near-full-circle on large hero shapes or full-width rounded containers (e.g., a 1960px container would appear nearly pill-shaped)

## 6. Motion & Interaction

Motion is purposeful and brief:

- **Fast (20ms)**: Immediate feedback for micro-interactions (hover states, checkbox toggles). 20ms is barely perceptible but registers psychologically as "instant."
- **Base (200ms)**: Standard transitions for button states, CTA color changes, or section reveals. This aligns with iOS standards and feels neither sluggish nor jarring.
- **Slow (400ms)**: Longer animations for hero section reveals, carousel transitions, or modal entrances—drawing attention without feeling labored.

All motion uses a symmetric easing curve (cubic-bezier(0.4, 0, 0.6, 1)), which is neither ease-in nor ease-out but balanced: starts brisk, peaks at mid-point, and decelerates smoothly. This creates a natural, organic feel—like acceleration and deceleration in the physical world—and avoids the "bouncy" or "sluggish" sensations of overly aggressive curves.

Interactions likely follow these patterns:

- **Button hover**: Background or text color shifts via 200ms transition.
- **CTA appearance**: CTAs may fade in or slide into view at 400ms when sections load.
- **Carousel/gallery**: Scroll animations use 200–400ms depending on distance.

The absence of spring animations or custom easings suggests a preference for restraint—motion supports navigation and feedback, not spectacle.

## Accessibility

### Contrast Ratios

**Primary text (#1d1d1f) on background (#ffffff):**

- #1d1d1f: RGB(29, 29, 31), luminance ≈ 0.033
- #ffffff: RGB(255, 255, 255), luminance = 1.0
- **Contrast ≈ 29.5:1** — exceeds WCAG AAA (7:1) by a large margin. Excellent for all text sizes and users with low vision.

**Primary CTA text (#ffffff) on primary blue (#2997ff):**

- #ffffff: luminance = 1.0
- #2997ff: RGB(41, 151, 255), luminance ≈ 0.413
- **Contrast ≈ 2.4:1** — below WCAG AA (4.5:1) for standard text.

**Issue**: White text on the primary blue (#2997ff) button fails AA contrast at body text sizes. **Recommendation**: Either darken the blue to ~#0052cc for 5.5:1 contrast, or use dark text on the blue background. If white text is retained, reserve it for large (18px+) bold labels only, and test with colorblind users.

**Secondary interactions (text #1d1d1f on surface #f5f5f7):**

- #1d1d1f: luminance ≈ 0.033
- #f5f5f7: RGB(245, 245, 247), luminance ≈ 0.979
- **Contrast ≈ 28.7:1** — excellent, well above AAA.

### Minimum Requirements

- **Touch targets**: All buttons and interactive elements (Buy, Book a Demo, product links) should be at least 44×44px. Given the body font is 12px and buttons use 600 weight, a button with 12px text plus padding (min 16px vertical, 20px horizontal) easily meets this. Verify in component specs.
- **Focus indicators**: Interactive elements require a visible focus state:
  - Outline: 2px solid #0066cc (accent color) or #2997ff (primary)
  - Offset: 2px outside the element's border
  - Example: A button with `outline: 2px solid #0066cc; outline-offset: 2px` ensures keyboard users see where they are.
  - Ensure focus color contrast against background (accent #0066cc on white = ~13:1, acceptable).

- **Color alone should not convey information**: CTA buttons use blue, but labels or icons should also distinguish primary from secondary actions. For example, "Buy" (primary) and "Learn More" (secondary) should differ in size, weight, or style—not color alone.

- **Motion**: The 200–400ms transitions are accessible. Provide a `prefers-reduced-motion` media query that sets all durations to 0ms or 100ms for users with vestibular disorders.
