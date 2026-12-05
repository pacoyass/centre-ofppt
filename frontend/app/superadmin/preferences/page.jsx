import { redirect } from "next/navigation";
import { fetchEmailPreferences, fetchUser } from "@/actions/auth-queries";
import { EmailPreferencesForm } from "@/components/account/EmailPreferencesForm";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/lib/auth/roles";

export const metadata = {
  title: "Preferences",
  description: "Customize your TOPOS experience.",
};

/**
 * The preference contract currently exposes one group: email notifications.
 * The heading below names it precisely rather than implying that additional
 * settings (theme, layout) exist, because they have no persistence yet.
 */
export default async function SuperadminPreferencesPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, ["SUPERADMIN"]);
  if (gate) redirect(gate.redirect);

  const prefs = await fetchEmailPreferences();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <PageHeader
        eyebrow="My Account"
        title="Preferences"
        description="Customize your TOPOS experience."
      />

      <section className="rounded-topos-3 border border-topos-line bg-topos-surface p-5">
        <h2 className="mb-1 text-sm font-semibold text-topos-ink">
          Email notifications
        </h2>
        <p className="mb-4 text-xs text-topos-ink-muted">
          Choose which emails TOPOS sends to your address.
        </p>
        <EmailPreferencesForm initialPrefs={prefs} />
      </section>
    </div>
  );
}
