import { redirect } from "next/navigation";
import { fetchEmailPreferences, fetchUser } from "@/actions/auth-queries";
import { EmailPreferencesForm } from "@/components/account/EmailPreferencesForm";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Email Preferences | Identity Center",
  description: "Manage your email notification preferences.",
};

export default async function EmailPreferencesPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.USER]);
  if (gate) redirect(gate.redirect);

  const prefs = await fetchEmailPreferences();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader
        eyebrow="Account"
        title="Email preferences"
        description="Control which emails you receive from us. Critical emails — password resets and address verification — cannot be turned off."
      />
      <Card>
        <CardContent className="pt-4">
          <EmailPreferencesForm initialPrefs={prefs} />
        </CardContent>
      </Card>
    </div>
  );
}
