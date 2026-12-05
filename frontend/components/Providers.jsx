"use client";

import { GoogleOAuthProvider } from "@react-oauth/google";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";

/**
 * App-wide providers — deliberately without a motion provider.
 *
 * `MotionConfig reducedMotion="user"` used to sit here. Because this component
 * is rendered by the root layout, that single line put the whole of Framer
 * Motion on every route in the app, including the public pages and the sign-in
 * screens that animate with CSS. Phase 3′ moved the policy down into the three
 * shells that actually host Framer animations — `ConsoleShell`,
 * `WorkspaceShell` and `AuthShell` — so `prefers-reduced-motion` is still
 * honoured everywhere Framer runs, and the routes that never import Framer stop
 * shipping 44 KB gzip of it.
 */
export default function Providers({ children }) {
  const [queryClient] = useState(() => new QueryClient());
  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

  return (
    <GoogleOAuthProvider clientId={googleClientId || ""}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </GoogleOAuthProvider>
  );
}
