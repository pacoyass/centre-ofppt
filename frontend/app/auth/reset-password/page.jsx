import { redirect } from "next/navigation";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import ResetPasswordClient from "./ResetPasswordClient";

export const metadata = {
  title: "Reset password",
  description: "Reset your password",
};

/**
 * Password reset is a public website page (Turn 314). `proxy.js` redirects an
 * active session away from this route, so no session is read. The missing-token
 * guard is unchanged.
 */
export default async function ResetPasswordPage({ searchParams }) {
  const params = await searchParams;
  const token = params?.token;

  if (!token) {
    redirect("/auth/login");
  }

  return (
    <WebsiteLayout>
      <ResetPasswordClient token={token} />
    </WebsiteLayout>
  );
}
