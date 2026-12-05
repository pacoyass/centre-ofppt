import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import { AvatarUpload } from "@/components/account/AvatarUpload";
import DeleteAccountClient from "@/components/account/DeleteAccountClient";
import { ProfileForm } from "@/components/account/ProfileForm";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "My Profile",
  description: "Manage your personal account information.",
};

/**
 * Only the current administrator's own profile. Platform account management
 * lives on /superadmin/users; this page never lists or edits other accounts.
 */
export default async function SuperadminProfilePage() {
  const user = await fetchUser();
  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader
        eyebrow="My Account"
        title="My Profile"
        description="Manage your personal account information."
      />

      <section className="rounded-topos-3 border border-topos-line bg-topos-surface p-5">
        <h2 className="mb-4 text-sm font-semibold text-topos-ink">Avatar</h2>
        <AvatarUpload currentAvatarUrl={user.avatarUrl} userName={user.name} />
      </section>

      <section className="rounded-topos-3 border border-topos-line bg-topos-surface p-5">
        <h2 className="mb-4 text-sm font-semibold text-topos-ink">
          Personal information
        </h2>
        <ProfileForm user={user} />
      </section>

      <section className="rounded-topos-3 border border-topos-danger/30 bg-topos-danger-soft p-5">
        <h2 className="mb-1 text-sm font-semibold text-topos-ink">
          Danger zone
        </h2>
        <p className="mb-4 text-xs text-topos-ink-muted">
          Permanently removing your account signs you out of every device.
        </p>
        <DeleteAccountClient />
      </section>
    </div>
  );
}
