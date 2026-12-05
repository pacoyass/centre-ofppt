import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { AvatarUpload } from "@/components/account/AvatarUpload";
import DeleteAccountClient from "@/components/account/DeleteAccountClient";
import { ProfileForm } from "@/components/account/ProfileForm";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Profile",
  description: "Manage your profile information.",
};

/**
 * `/account` — the student's own profile.
 *
 * ## Why this page is in Slice 9
 *
 * It is the destination of the shell's first nav entry, which is labelled
 * "Profile" precisely because this is what it opens (`app/account/layout.jsx`
 * records that reasoning). Every other student surface was redesigned in slices 2
 * and 7 — assessments, results, appeals, security, notifications, preferences,
 * export, delete — and this one was in neither list, so it stayed on the original
 * vocabulary inside a redesigned shell: a raw `<h1 className="text-xl font-bold
 * text-foreground">`, a `/60` subtitle, and three hand-rolled
 * `border border-border rounded-lg p-6` panels instead of the shared primitives.
 *
 * It is now the same `PageHeader` + `Card` composition the sibling pages use, which
 * also gives it the page's single `h1` at the display scale rather than a 20px bold
 * line.
 *
 * ## What did not change
 *
 * Both guards, in order: the signed-out redirect, then the `USER` role gate. The
 * three child components are unchanged in behaviour; `DeleteAccountClient` still
 * owns its own confirmation contract (an owner decision, deliberately untouched).
 */
export default async function AccountProfilePage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.USER]);
  if (gate) redirect(gate.redirect);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Profile"
        description="Manage your public profile information and avatar."
      />

      <Card>
        <CardContent>
          <AvatarUpload
            currentAvatarUrl={user.avatarUrl}
            userName={user.name}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <ProfileForm user={user} />
        </CardContent>
      </Card>

      {/* Destructive zone: the danger tone is earned here, and it uses the token
          pair rather than the legacy `bg-destructive/5` tint. */}
      <Card className="border-topos-danger/40 bg-topos-danger-soft">
        <CardContent>
          <DeleteAccountClient />
        </CardContent>
      </Card>
    </div>
  );
}
