import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import ForgotPasswordClient from "./ForgotPasswordClient";

export const metadata = {
  title: "Recover account",
  description: "Reset your password",
};

/**
 * Account recovery is a public website page (Turn 314). `proxy.js` redirects an
 * active session away from this route, so no session is read.
 */
export default function ForgotPasswordPage() {
  return (
    <WebsiteLayout>
      <ForgotPasswordClient />
    </WebsiteLayout>
  );
}
