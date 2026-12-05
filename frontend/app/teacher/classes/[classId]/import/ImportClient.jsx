"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  cancelImportBatch,
  confirmImportBatch,
  createImportBatch,
} from "@/actions/imports";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ImportRowsTable } from "./ImportRowsTable";

/**
 * The import screen — `implementation_roadmap.md` item 3.8.
 *
 * Upload → preview → rows (inline edit, duplicates filter, bulk resolution) →
 * summary → confirm → one-time credentials.
 *
 * ## The summary is a gate, not a formality
 * Confirmation creates accounts. The dialog restates what is about to happen —
 * how many rows will be created, enrolled or skipped — and requires an explicit
 * acknowledgement when any row will be skipped (FR-D-11, "no silent import"). The
 * counts it shows are the ones the backend reported, never a re-derivation.
 *
 * ## The credentials are shown once and then forgotten
 * `confirm` returns plaintext temporary passwords. They are held in component
 * state, rendered in one panel, and dropped when that panel is dismissed — there is
 * no route, no storage and no refetch that could show them again
 * (`credential_handoff_contract.md` § 2, § 6.2). A reload therefore loses them,
 * which is the documented behaviour, not an accident.
 *
 * ## The mapping step is read-only
 * `detectedColumns` is displayed and nothing more. The backend exposes no endpoint
 * to change a column mapping: a PDF row is corrected one at a time through
 * `PATCH /rows/:rowId`, which is what `ImportRowsTable` does. Rendering an editable
 * mapping here would promise a write that does not exist.
 */
export function ImportClient({ classId, className, batch, rows }) {
  const router = useRouter();

  const [uploadState, uploadAction, uploadPending] = useActionState(
    createImportBatch,
    null,
  );
  const [confirmState, confirmAction, confirmPending] = useActionState(
    confirmImportBatch,
    null,
  );
  const [cancelState, cancelAction, cancelPending] = useActionState(
    cancelImportBatch,
    null,
  );

  const [credentials, setCredentials] = useState(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  // Radix restores focus to its own `Dialog.Trigger`, and this dialog is opened by
  // state rather than by a trigger element. Without this ref the close would drop
  // focus onto `<body>`, stranding a keyboard user at the top of the document.
  const reviewRef = useRef(null);

  // A successful upload has an id but no page for it yet: the Server Action cannot
  // redirect to a URL it learns at runtime, so the URL is written here and the
  // Server Component re-reads the batch from it.
  useEffect(() => {
    if (!uploadState) return;

    if (uploadState.success && uploadState.batchId) {
      router.push(
        `/teacher/classes/${classId}/import?batchId=${encodeURIComponent(uploadState.batchId)}`,
      );
      return;
    }

    if (!uploadState.success) toast.error(uploadState.message);
  }, [uploadState, router, classId]);

  useEffect(() => {
    if (!confirmState) return;

    setSummaryOpen(false);

    if (!confirmState.success) {
      toast.error(confirmState.message);
      return;
    }

    if (confirmState.credentials?.length > 0) {
      setCredentials(confirmState.credentials);
    } else if (confirmState.alreadyConfirmed) {
      toast.info(confirmState.message);
    }

    router.refresh();
  }, [confirmState, router]);

  useEffect(() => {
    if (!cancelState) return;

    if (cancelState.success) {
      toast.success(cancelState.message);
      router.push(`/teacher/classes/${classId}/import`);
      return;
    }

    toast.error(cancelState.message);
  }, [cancelState, router, classId]);

  const dismissCredentials = () => {
    // The panel is gone, and the only copy of the plaintext went with it.
    setCredentials(null);
  };

  if (!batch) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Import students into {className}</CardTitle>
          <CardDescription>
            Upload a CSV or PDF. Nothing is created until you confirm, and the
            batch can be cancelled at any time before that.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={uploadAction} className="space-y-4">
            <input type="hidden" name="classGroupId" value={classId} />

            <div className="space-y-1.5">
              <Label htmlFor="import-file">CSV or PDF file</Label>
              <Input
                id="import-file"
                name="file"
                type="file"
                required
                accept=".csv,.pdf,text/csv,text/plain,application/pdf"
                disabled={uploadPending}
                aria-describedby="import-file-hint"
              />
              <p
                id="import-file-hint"
                className="text-xs text-muted-foreground"
              >
                Up to 5 MB. The file's content is checked, not its name — a
                renamed HTML or ZIP file is refused.
              </p>
            </div>

            {uploadState?.success === false ? (
              <p role="alert" className="text-xs text-topos-danger">
                {uploadState.message}
              </p>
            ) : null}

            <Button type="submit" disabled={uploadPending}>
              {uploadPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : null}
              {uploadPending ? "Parsing…" : "Upload and preview"}
            </Button>
          </form>
        </CardContent>
      </Card>
    );
  }

  const columns = batch.detectedColumns ?? null;
  const needsAcknowledgement = batch.invalidRows > 0;
  const isSettled = batch.status !== "PARSED";

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{batch.fileName}</CardTitle>
          <CardDescription>
            {batch.fileType} · {batch.status} · {batch.totalRows} rows ·{" "}
            {batch.validRows} valid · {batch.invalidRows} with problems
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {columns ? (
            <div>
              <p className="text-xs tracking-wider text-muted-foreground uppercase">
                Detected columns
              </p>
              <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                {Object.entries(columns).map(([field, header]) => (
                  <div key={field} className="flex gap-2">
                    <dt className="font-medium">{header}</dt>
                    <dd className="text-muted-foreground">→ {field}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                Detected on upload and shown for confirmation. The mapping
                cannot be changed here — correct individual rows instead.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No column mapping was detected. A PDF batch is staged unmapped
              until its rows are corrected.
            </p>
          )}

          {isSettled ? (
            <p className="text-sm text-muted-foreground">
              This batch is {batch.status.toLowerCase()} and can no longer be
              changed.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                ref={reviewRef}
                type="button"
                onClick={() => setSummaryOpen(true)}
                disabled={confirmPending}
              >
                Review and confirm
              </Button>

              <form action={cancelAction}>
                <input type="hidden" name="batchId" value={batch.id} />
                <input type="hidden" name="classGroupId" value={classId} />
                <Button
                  type="submit"
                  variant="outline"
                  disabled={cancelPending}
                >
                  {cancelPending ? "Cancelling…" : "Cancel batch"}
                </Button>
              </form>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={summaryOpen}
        // While the confirm request is in flight the dialog cannot be dismissed,
        // which is what the previously-disabled "Go back" button enforced. Radix
        // would otherwise close on Escape or an overlay click mid-submit.
        onOpenChange={(next) => {
          if (!confirmPending) setSummaryOpen(next);
        }}
      >
        <DialogContent
          // Radix's own restore hook, pointed at the button that opened the
          // dialog. This is not a hand-rolled focus trap: the trap, the Escape
          // handling and `aria-modal` all still come from the primitive.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            reviewRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Confirm this import</DialogTitle>
          </DialogHeader>

          <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
            <dt className="text-topos-ink-muted">Rows in the batch</dt>
            <dd className="tabular-nums">{batch.totalRows}</dd>
            <dt className="text-topos-ink-muted">Valid</dt>
            <dd className="tabular-nums">{batch.validRows}</dd>
            <dt className="text-topos-ink-muted">With problems</dt>
            <dd className="tabular-nums">{batch.invalidRows}</dd>
          </dl>

          <p className="mt-4 text-sm text-topos-ink-muted">
            Confirming creates the accounts for the valid rows. It cannot be
            undone, and the temporary passwords are shown exactly once
            afterwards.
          </p>

          {needsAcknowledgement ? (
            <label className="mt-4 flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                className="mt-0.5 size-4 accent-topos-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-topos-focus"
              />
              <span>
                I understand that {batch.invalidRows} rows with problems will be
                skipped.
              </span>
            </label>
          ) : null}

          <form action={confirmAction} className="mt-6 flex justify-end gap-2">
            <input type="hidden" name="batchId" value={batch.id} />
            <input type="hidden" name="classGroupId" value={classId} />
            {needsAcknowledgement ? (
              <input
                type="hidden"
                name="acknowledgeSkipped"
                value={acknowledged ? "true" : "false"}
              />
            ) : null}

            <Button
              type="button"
              variant="ghost"
              onClick={() => setSummaryOpen(false)}
              disabled={confirmPending}
            >
              Go back
            </Button>

            <Button
              type="submit"
              disabled={
                confirmPending || (needsAcknowledgement && !acknowledged)
              }
            >
              {confirmPending ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : null}
              {confirmPending ? "Confirming…" : "Confirm import"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {credentials && credentials.length > 0 ? (
        <Card className="border-primary/40">
          <CardHeader>
            <CardTitle>One-time temporary passwords</CardTitle>
            <CardDescription>
              Shown once. They are not stored in plaintext and cannot be shown
              again — copy them now and hand them over in person. Reloading this
              page discards them.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Row</TableHead>
                    <TableHead>Student number</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Temporary password</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {credentials.map((entry) => (
                    <TableRow key={`${entry.rowNumber}-${entry.studentNumber}`}>
                      <TableCell className="tabular-nums">
                        {entry.rowNumber}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {entry.studentNumber ?? "—"}
                      </TableCell>
                      <TableCell>{entry.email ?? "—"}</TableCell>
                      <TableCell className="font-mono text-xs">
                        {entry.temporaryPassword ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={dismissCredentials}
            >
              I have copied them — hide
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Rows</CardTitle>
          <CardDescription>
            Correct a row in place, filter by duplicate kind, or resolve many at
            once.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rows ? (
            <ImportRowsTable
              classId={classId}
              batchId={batch.id}
              rows={rows}
              disabled={isSettled}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              The rows could not be loaded.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
