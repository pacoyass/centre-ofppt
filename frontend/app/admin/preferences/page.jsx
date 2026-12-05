import { redirect } from "next/navigation";
import { fetchEmailPreferences, fetchUser } from "@/actions/auth-queries";
import { EmailPreferencesForm } from "@/components/account/EmailPreferencesForm";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Email Preferences | Admin Panel",
  description: "Manage your email notification preferences.",
};

export default async function AdminEmailPreferencesPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, ["ADMIN"]);
  if (gate) redirect(gate.redirect);

  const prefs = await fetchEmailPreferences();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        title="Email Preferences"
        description="Control which emails you receive from us."
      />

      <Card>
        <CardContent className="pt-4">
          <EmailPreferencesForm initialPrefs={prefs} />
        </CardContent>
      </Card>
    </div>
  );
}
