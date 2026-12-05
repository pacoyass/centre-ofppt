import { redirect } from "next/navigation";
import { fetchUser } from "@/actions/auth-queries";
import DeleteAccountClient from "@/components/account/DeleteAccountClient";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Delete Account | Identity Center",
  description: "Permanently delete your account and all associated data.",
};

export default async function AccountDeletePage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");
  const gate = requireRole(user, [ROLES.USER]);
  if (gate) redirect(gate.redirect);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Delete account"
        description="Permanently delete your account and all associated data. This cannot be undone."
      />
      <Card className="border-topos-danger/40 bg-topos-danger-soft">
        <CardContent className="pt-4">
          <DeleteAccountClient />
        </CardContent>
      </Card>
    </div>
  );
}
