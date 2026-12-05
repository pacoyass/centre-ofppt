import Link from "next/link";
import { redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchClasses } from "@/actions/class-queries";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { AssessmentForm } from "../AssessmentForm";

export const metadata = { title: "New assessment" };

/** Enough classes to cover a teacher's active set without paginating a form. */
const CLASS_LIMIT = 100;

/**
 * `/teacher/assessments/new` — create a draft.
 *
 * The class list is read only so the form can offer them; a draft may be saved
 * without one, and publishing is what requires a class. Nothing here decides
 * ownership — the backend derives the teacher from the session, and the class
 * grid was already scoped to them.
 */
export default async function NewAssessmentPage() {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const classes = await fetchClasses({
    limit: CLASS_LIMIT,
    status: "ACTIVE",
    sort: "name",
    order: "asc",
  });

  if (classes.state === "unauthenticated") redirect("/auth/login");

  // A failed class read must not silently become "you have no classes": the
  // form would then create an unassignable draft without saying why.
  const options = classes.state === "ok" ? classes.page.items : [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Assessments"
        title="New assessment"
        description="Start a draft. It stays private until you publish it to a class, and it can be edited freely while it is still a draft."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/teacher/assessments">Back to assessments</Link>
          </Button>
        }
      />

      {classes.state === "error" ? (
        <p
          role="alert"
          className="rounded-topos-2 border border-topos-danger/40 bg-topos-danger-soft px-3 py-2 text-sm text-topos-danger"
        >
          Your classes could not be loaded, so none can be assigned here. Reload
          to try again.
        </p>
      ) : null}

      <div className="max-w-2xl rounded-topos-3 border border-border bg-card p-6">
        <AssessmentForm classes={options} />
      </div>
    </div>
  );
}
