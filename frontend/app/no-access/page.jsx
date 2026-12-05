import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";

export const metadata = {
  title: "No access | TOPOS",
  description: "This account holds no recognised TOPOS workspace.",
};

/**
 * Where an account goes when the frontend recognises none of its roles.
 *
 * Authenticated only, and that is the whole point. There is no `requireRole`, no
 * `ROLES` import, no workspace requirement and no redirect of its own beyond the
 * signed-out case, because this page is the destination that `getRoleSecurityUrl`
 * and `getPostLoginUrl` return when an account holds no role this frontend knows.
 * A gate here would send the account straight back to the URL it arrived from --
 * the `/account/security` loop this page exists to end.
 *
 * The session is left untouched. An unrecognised role is a routing dead end, not
 * a reason to sign anyone out, and nothing here revokes or refreshes a token.
 */
export default async function NoAccessPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-16">
      <PageHeader
        eyebrow="Account"
        title="No workspace available"
        description="Your account is signed in, but none of its roles matches a workspace this application knows how to open."
      />

      <Card>
        <CardContent className="pt-4">
          <p className="text-sm/relaxed text-topos-ink-muted">
            This is a routing decision, not a lockout: your session is still
            active. Access is granted by a role, so the account needs one of the
            recognised roles before any workspace becomes reachable. An
            administrator can review the account&apos;s role assignment.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
