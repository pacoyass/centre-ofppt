import { redirect } from "next/navigation";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import VerifyEmailClient from "./VerifyEmailClient";

export const metadata = {
  title: "Verify email",
  description: "Verify your email address",
};

/**
 * E-mail verification is a public website page (Turn 314). `proxy.js` redirects
 * an active session away from this route, so no session is read. The
 * missing-token guard is unchanged.
 */
export default async function VerifyEmailPage({ searchParams }) {
  const params = await searchParams;
  const token = params?.token;

  if (!token) {
    redirect("/auth/login");
  }

  return (
    <WebsiteLayout>
      <VerifyEmailClient token={token} />
    </WebsiteLayout>
  );
}
