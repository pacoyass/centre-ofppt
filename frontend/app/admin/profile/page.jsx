import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { AvatarUpload } from "@/components/account/AvatarUpload";
import DeleteAccountClient from "@/components/account/DeleteAccountClient";
import { ProfileForm } from "@/components/account/ProfileForm";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Profile | Admin Panel",
  description: "Manage your profile information.",
};

export default async function AdminProfilePage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["ADMIN"]);
  if (gate) redirect(gate.redirect);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Profile"
        description="Manage your public profile information and avatar."
      />

      <Card>
        <CardContent className="pt-4">
          <AvatarUpload
            currentAvatarUrl={user.avatarUrl}
            userName={user.name}
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-4">
          <ProfileForm user={user} />
        </CardContent>
      </Card>

      {/* The one destructive surface on the page keeps a danger tint so it does
          not read as an ordinary settings panel. */}
      <Card className="border-topos-danger/40 bg-topos-danger-soft">
        <CardContent className="pt-4">
          <DeleteAccountClient />
        </CardContent>
      </Card>
    </div>
  );
}
