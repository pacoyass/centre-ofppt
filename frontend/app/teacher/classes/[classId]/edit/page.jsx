import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchClass } from "@/actions/class-queries";
import { ClassForm } from "@/components/classes/ClassForm";
import { ClassLifecycleForm } from "@/components/classes/ClassLifecycleForm";
import { Button } from "@/components/ui/button";
import { ROLES, requireRole } from "@/lib/auth/roles";

export const metadata = { title: "Edit class" };

/**
 * `/teacher/classes/[classId]/edit` — edit form prefilled from the real record.
 *
 * An archived class is refused by the backend with `409 CLASS_ARCHIVED`
 * (BR-1.6/BR-1.9), so the page states that instead of rendering a form whose
 * submission would fail. Restoring stays one click away.
 */
export default async function EditClassPage({ params }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const { classId } = await params;
  const result = await fetchClass(classId);

  if (result.state === "unauthenticated") redirect("/auth/login");
  if (result.state === "not-found") notFound();

  if (result.state === "error") {
    return (
      <div className="space-y-6">
        <Link
          href="/teacher/classes"
          className="text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          ← Back to classes
        </Link>
        <div
          role="alert"
          className="rounded-topos-3 border border-topos-danger/40 bg-topos-danger-soft p-6"
        >
          <h1 className="text-base font-semibold text-topos-danger">
            This class could not be loaded
          </h1>
          <p className="mt-2 text-sm text-topos-ink-muted">
            {result.message || "The request to the server failed."}
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link href={`/teacher/classes/${classId}/edit`}>Try again</Link>
          </Button>
        </div>
      </div>
    );
  }

  const record = result.class;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/teacher/classes/${record.id}`}
          className="text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          ← Back to class
        </Link>
        <h1 className="mt-3 text-3xl font-bold tracking-tight md:text-4xl">
          Edit class
        </h1>
        <p className="mt-2 max-w-2xl text-muted-foreground">
          Changing a name, code or description never affects assessment
          versions, attempts or results.
        </p>
      </div>

      {record.status === "ARCHIVED" ? (
        <div className="max-w-2xl rounded-topos-3 border border-border bg-card p-6">
          <h2 className="text-base font-semibold">
            This class is archived and cannot be edited
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Restore it first, then change its name, code or description. Its
            roster and history stay intact either way.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <ClassLifecycleForm classId={record.id} status={record.status} />
            <Button asChild variant="ghost" size="sm">
              <Link href={`/teacher/classes/${record.id}`}>View class</Link>
            </Button>
          </div>
        </div>
      ) : (
        <div className="max-w-2xl rounded-topos-3 border border-border bg-card p-6">
          <ClassForm mode="edit" classRecord={record} />
        </div>
      )}
    </div>
  );
}
