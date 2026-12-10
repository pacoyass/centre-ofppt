import { Geist, Geist_Mono } from "next/font/google";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import { SessionCheck } from "@/components/auth/SessionCheck";
import { FloatingThemeToggle } from "@/components/layout/FloatingThemeToggle";
import Providers from "@/components/Providers";
import { ThemeProvider } from "@/components/theme-provider";
import { readLocale } from "@/lib/i18n/server";
import "./globals.css";

/**
 * There is no `loading.jsx` beside this file, deliberately.
 *
 * A root fallback wraps every route, and on a cold load of `/` its
 * "Loading..." text became the first contentful paint while the page waited in a
 * hidden streaming container for React to swap it in: LCP median 1,940 ms with
 * the boundary against 1,044 ms without it, TTFB unchanged (565 -> 566 ms). The
 * segments that need navigation feedback declare their own boundary
 * (`app/{superadmin,admin,teacher,account,auth}/loading.jsx`).
 *
 * `__tests__/app/root-loading-boundary.test.js` pins both halves of that
 * decision. Re-adding a root fallback re-introduces the measured regression.
 */

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * The Newsreader preload that used to live here was removed with the Apple
 * re-theme: `DESIGN.md` sets display, heading and body all in SF Pro, so the
 * serif is referenced by no rule and the `<link rel="preload">` below was paying
 * a 57 KB font request on the largest-contentful-paint path for nothing. The
 * measurement that justified it is kept in `globals.css` beside the deleted
 * `@font-face`, so it can be restored deliberately if a display serif returns.
 */

export const metadata = {
  title: {
    default: "TOPOS — Academic workspace",
    template: "%s | TOPOS",
  },
  description:
    "TOPOS is the academic workspace used by a professor of computer networks and his students: accounts, roles, secure sign-in, sessions and an audit trail.",
  openGraph: {
    title: "TOPOS — Academic workspace",
    description:
      "Accounts, roles, secure sign-in and an audit trail for a computer-networks course.",
    type: "website",
  },
};

export const viewport = {
  // Matches `--topos-canvas` in the dark theme (#000000). The light canvas is
  // #f5f5f7, and a single value cannot describe both — a media-query pair here
  // is a separate change from the palette swap.
  themeColor: "#000000",
  backgroundColor: "#000000",
};

export default async function RootLayout({ children }) {
  // Phase 2.2: reuse the single per-request nonce that `proxy.js` already
  // generates and forwards as `x-nonce`. Reading request headers here is what
  // renders this layout — and every route beneath it — dynamically, which a
  // nonce-based CSP requires.
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  // i18n phase 1: resolve the visitor's preferred locale. Reading cookies adds no
  // cost here because the nonce read above already makes the tree dynamic.
  //
  // `lang` deliberately stays `en` for now. `lang` describes the language the
  // document is actually written in, and every string on screen is still English;
  // announcing `fr` over English text would make a screen reader pronounce it as
  // French, which is an accessibility regression dressed up as a feature. The
  // preference is carried in `data-locale`, and `lang` flips to it in the phase
  // that actually translates the strings. `dir` follows the same rule, so Arabic
  // does not mirror a layout that is still LTR-authored.
  const locale = await readLocale();

  return (
    <html
      lang="en"
      dir="ltr"
      data-locale={locale}
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body
        className="min-h-full flex flex-col bg-background text-foreground transition-colors duration-500"
        suppressHydrationWarning
      >
        <script
          nonce={nonce}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: required for SSR theme flash prevention
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=document.cookie.match(/theme=([^;]+)/)?.[1]||"system";t=t==="system"?window.matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light":t;document.documentElement.classList.add(t)}catch(e){}})()`,
          }}
        />
        <ThemeProvider defaultTheme="system" enableSystem>
          <Providers>
            <SessionCheck />
            <div className="relative z-10 flex flex-col min-h-screen">
              {children}
            </div>
            {/* UI Phase 2.1: shell routes carry the theme control in their
                topbar; this renders the overlay only where there is no shell. */}
            <FloatingThemeToggle />
          </Providers>
          <Toaster richColors closeButton position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
