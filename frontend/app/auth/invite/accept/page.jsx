import { fetchUser, getInvitationStatus } from "@/actions/auth-queries";
import { WebsiteLayout } from "@/components/layout/WebsiteLayout";
import { getPostLoginUrl } from "@/lib/auth/roles";
import AcceptInvitationClient from "./AcceptInvitationClient";

export const metadata = {
  title: "Accept invitation",
  description: "Complete your TOPOS invitation.",
};

/**
 * Invitation acceptance is a **public website page**, not a dashboard route.
 *
 * A recipient opening the link from an inbox is normally anonymous, so the page
 * must be reachable without a session, must keep the website navbar and the
 * shared website frame (Turn 314), and must show the same frame for every
 * terminal state — pending, already accepted, revoked, expired, unavailable or
 * unrecognised. It therefore renders `WebsiteLayout` unconditionally: no
 * dashboard sidebar, no workspace shell, no bare standalone panel.
 *
 * The frame is never derived from the invitation's role or from the sender. The
 * only session this page reads is the visitor's own (`fetchUser`), and it is
 * used for one thing: the header's call to action and a single link back to
 * where that visitor already belongs. A visitor without a session stays
 * anonymous here until they authenticate; rendering a website page grants
 * nothing, and `getPostLoginUrl` only chooses that back link.
 *
 * Authorization is untouched: the gates that protect `/superadmin/**`,
 * `/admin/**`, `/teacher/**` and `/account/**` all live in those subtrees'
 * layouts, not here. The token is passed to the acceptance action unchanged and
 * is never used to decide navigation.
 */
export default async function AcceptInvitationPage({ searchParams }) {
  const params = await searchParams;
  const token = typeof params?.token === "string" ? params.token : "";

  const [status, user] = await Promise.all([
    getInvitationStatus(token),
    fetchUser(),
  ]);

  // Only the back-link destination depends on the visitor's own session.
  const accountHref = user ? getPostLoginUrl(user) : null;
  const accountLabel =
    accountHref === "/superadmin" || accountHref === "/admin"
      ? "Back to console"
      : "Back to your workspace";

  return (
    <WebsiteLayout session={user} workspaceHref={accountHref}>
      <AcceptInvitationClient
        token={token}
        status={status}
        isSignedIn={Boolean(user)}
        accountHref={accountHref}
        accountLabel={accountLabel}
      />
    </WebsiteLayout>
  );
}
