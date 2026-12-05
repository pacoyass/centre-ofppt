import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { fetchUser } from "@/actions/auth-queries";
import { fetchClass } from "@/actions/class-queries";
import { fetchImportBatch, fetchImportRows } from "@/actions/import-queries";
import { Button } from "@/components/ui/button";
import { ROLES, requireRole } from "@/lib/auth/roles";
import { ImportClient } from "./ImportClient";

export const metadata = { title: "Import students" };

/**
 * `/teacher/classes/[classId]/import` — `implementation_roadmap.md` item 3.8,
 * first slice: upload → preview → the persisted rows.
 *
 * Server Component. It authenticates, resolves the class (which is also the
 * ownership proof: a foreign class answers 404 by design), and then reads the
 * batch when the URL names one. The interactive parts — the upload form, the row
 * table and the confirm — live in `ImportClient`, because they hold form state.
 *
 * ## Why the batch lives in the URL
 * The upload is a Server Action, and a Server Action cannot redirect to a URL it
 * only learns at runtime **and** return data to the same render. The batch id is
 * therefore written into `?batchId=…` by the client after a successful upload,
 * which also makes the screen shareable and reloadable: a teacher who refreshes
 * sees the same batch instead of an empty form.
 */
export default async function ImportPage({ params, searchParams }) {
  const user = await fetchUser();
  if (!user) redirect("/auth/login");

  const gate = requireRole(user, [ROLES.TEACHER]);
  if (gate) redirect(gate.redirect);

  const { classId } = await params;
  const query = (await searchParams) ?? {};
  const batchId = typeof query.batchId === "string" ? query.batchId.trim() : "";

  const classResult = await fetchClass(classId);

  if (classResult.state === "unauthenticated") redirect("/auth/login");
  // A class owned by another teacher answers 404, never 403, so both are "not
  // found" here and the id cannot be probed.
  if (classResult.state === "not-found") notFound();

  if (classResult.state !== "ok" || !classResult.class) {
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
            {classResult.message || "The request to the server failed."}
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link href={`/teacher/classes/${classId}/import`}>Try again</Link>
          </Button>
        </div>
      </div>
    );
  }

  let batch = null;
  let rows = null;

  if (batchId) {
    const batchResult = await fetchImportBatch(batchId);

    if (batchResult.state === "unauthenticated") redirect("/auth/login");
    // Same non-disclosure: an unknown batch and another teacher's batch are the
    // same answer.
    if (batchResult.state === "not-found") notFound();

    if (batchResult.state !== "ok") {
      return (
        <div className="space-y-6">
          <Link
            href={`/teacher/classes/${classId}`}
            className="text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            ← Back to class
          </Link>
          <div
            role="alert"
            className="rounded-topos-3 border border-topos-danger/40 bg-topos-danger-soft p-6"
          >
            <h1 className="text-base font-semibold text-topos-danger">
              This import could not be loaded
            </h1>
            <p className="mt-2 text-sm text-topos-ink-muted">
              {batchResult.message || "The request to the server failed."}
            </p>
            <Button asChild variant="outline" className="mt-4">
              <Link href={`/teacher/classes/${classId}/import`}>
                Start a new import
              </Link>
            </Button>
          </div>
        </div>
      );
    }

    batch = batchResult.batch;

    const rowsResult = await fetchImportRows(batchId, { limit: 50 });

    if (rowsResult.state === "ok") rows = rowsResult.rows;
  }

  return (
    <div className="space-y-6">
      <Link
        href={`/teacher/classes/${classId}`}
        className="text-sm font-medium text-muted-foreground hover:text-foreground"
      >
        ← Back to {classResult.class.name}
      </Link>

      <ImportClient
        classId={classId}
        className={classResult.class.name}
        batch={batch}
        rows={rows}
      />
    </div>
  );
}
