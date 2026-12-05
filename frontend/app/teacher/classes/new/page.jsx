import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { ClassForm } from "@/components/classes/ClassForm";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = { title: "New class" };

/** `/teacher/classes/new` — create form; the backend owns every rule it checks. */
export default async function NewClassPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/teacher/classes"
          className="text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          ← Back to classes
        </Link>
        <h1 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">
          New class
        </h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          The class is created as active and belongs to you. Names are unique
          per teacher, ignoring case.
        </p>
      </div>

      <div className="max-w-2xl rounded-topos-3 border border-border bg-card p-6">
        <ClassForm mode="create" />
      </div>
    </div>
  );
}
