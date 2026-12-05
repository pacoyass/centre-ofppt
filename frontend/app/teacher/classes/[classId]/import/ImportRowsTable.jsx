"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { bulkResolveImportRows, updateImportRow } from "@/actions/imports";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/**
 * The rows table — `implementation_roadmap.md` item 3.8, second slice.
 *
 * Three things the first slice did not have:
 *
 * 1. **Inline correction.** A row is edited in place — `PATCH /rows/:rowId` — which
 *    is the only way a PDF row can ever become confirmable: it is staged unmapped,
 *    so it carries no name, email or number until a teacher supplies them. Without
 *    this the batch could be uploaded and never confirmed.
 * 2. **The duplicates panel.** `duplicateKind` is what decides whether a resolution
 *    is even legal, so it is a filter, not a label: the panel narrows the table and
 *    the bulk bar acts on that narrowed set.
 * 3. **Bulk resolution.** One `resolution` over many rows, refused as a whole when
 *    any named row is an email conflict resolved to anything but `SKIP` — the
 *    backend decides that, and nothing here pre-judges it.
 *
 * ## Selection is local, and that is deliberate
 * Checked ids live in component state and are sent as `rowIds`. They are addressed
 * to this batch's rows and nothing else; the server re-loads them from the batch,
 * so a forged id cannot reach another teacher's row — it simply is not found.
 */

const RESOLUTIONS = [
  { value: "", label: "Default" },
  { value: "CREATE", label: "Create" },
  { value: "ENROLL_EXISTING", label: "Enroll existing" },
  { value: "UPDATE_EXISTING", label: "Update existing" },
  { value: "SKIP", label: "Skip" },
];

const BULK_RESOLUTIONS = RESOLUTIONS.filter((entry) => entry.value !== "");

const DUPLICATE_FILTERS = [
  { value: "", label: "All rows" },
  { value: "NONE", label: "No duplicate" },
  { value: "IN_FILE", label: "Duplicate in file" },
  { value: "EXISTING_STUDENT", label: "Existing student" },
  { value: "ALREADY_ENROLLED", label: "Already enrolled" },
];

export function ImportRowsTable({ classId, batchId, rows, disabled = false }) {
  const router = useRouter();

  const [updateState, updateAction, updatePending] = useActionState(
    updateImportRow,
    null,
  );
  const [bulkState, bulkAction, bulkPending] = useActionState(
    bulkResolveImportRows,
    null,
  );

  const [editingId, setEditingId] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [duplicateFilter, setDuplicateFilter] = useState("");

  useEffect(() => {
    if (!updateState) return;

    if (updateState.success) {
      toast.success("Row updated.");
      setEditingId(null);
      router.refresh();
      return;
    }

    toast.error(updateState.message);
  }, [updateState, router]);

  useEffect(() => {
    if (!bulkState) return;

    if (bulkState.success) {
      toast.success(
        `${bulkState.updated} row${bulkState.updated === 1 ? "" : "s"} updated.`,
      );
      setSelected(new Set());
      router.refresh();
      return;
    }

    toast.error(bulkState.message);
  }, [bulkState, router]);

  const items = rows?.items ?? [];

  const visible = useMemo(
    () =>
      duplicateFilter
        ? items.filter((row) => row.duplicateKind === duplicateFilter)
        : items,
    [items, duplicateFilter],
  );

  /** Only rows on screen can be selected, so a filter cannot leave a hidden id armed. */
  const selectedVisible = visible.filter((row) => selected.has(row.id));

  const toggle = (rowId) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      const everyVisibleSelected =
        visible.length > 0 && visible.every((row) => next.has(row.id));

      for (const row of visible) {
        if (everyVisibleSelected) next.delete(row.id);
        else next.add(row.id);
      }

      return next;
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="duplicate-filter">Duplicates</Label>
          <select
            id="duplicate-filter"
            value={duplicateFilter}
            onChange={(event) => setDuplicateFilter(event.target.value)}
            className="h-9 rounded-md border border-border bg-background px-2 text-sm"
          >
            {DUPLICATE_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <p className="text-xs text-muted-foreground">
          {duplicateFilter
            ? `${visible.length} of ${items.length} rows shown`
            : `${items.length} rows`}
        </p>
      </div>

      {selectedVisible.length > 0 ? (
        <form
          action={bulkAction}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 p-3"
        >
          <input type="hidden" name="batchId" value={batchId} />
          <input type="hidden" name="classGroupId" value={classId} />
          {selectedVisible.map((row) => (
            <input key={row.id} type="hidden" name="rowIds" value={row.id} />
          ))}

          <span className="text-sm font-medium">
            {selectedVisible.length} selected
          </span>

          <select
            name="resolution"
            required
            defaultValue=""
            aria-label="Resolution for the selected rows"
            className="h-9 rounded-md border border-border bg-background px-2 text-sm"
          >
            <option value="" disabled>
              Choose…
            </option>
            {BULK_RESOLUTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <Button type="submit" size="sm" disabled={bulkPending || disabled}>
            {bulkPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {bulkPending ? "Applying…" : "Apply to selected"}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelected(new Set())}
          >
            Clear
          </Button>
        </form>
      ) : null}

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <input
                  type="checkbox"
                  aria-label="Select every visible row"
                  checked={
                    visible.length > 0 &&
                    visible.every((row) => selected.has(row.id))
                  }
                  onChange={toggleAll}
                  disabled={disabled || visible.length === 0}
                />
              </TableHead>
              <TableHead>#</TableHead>
              <TableHead>First name</TableHead>
              <TableHead>Last name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Duplicate</TableHead>
              <TableHead>Problems</TableHead>
              <TableHead>Resolution</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length === 0 ? (
              <TableEmpty colSpan={9}>No rows match this filter.</TableEmpty>
            ) : (
              visible.map((row) =>
                editingId === row.id ? (
                  <TableRow key={row.id}>
                    <TableCell colSpan={9}>
                      <form
                        action={updateAction}
                        className="flex flex-wrap items-end gap-2"
                      >
                        <input type="hidden" name="batchId" value={batchId} />
                        <input
                          type="hidden"
                          name="classGroupId"
                          value={classId}
                        />
                        <input type="hidden" name="rowId" value={row.id} />

                        <div className="space-y-1">
                          <Label htmlFor={`first-${row.id}`}>First name</Label>
                          <Input
                            id={`first-${row.id}`}
                            name="firstName"
                            defaultValue={row.firstName ?? ""}
                            className="h-8 w-36"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`last-${row.id}`}>Last name</Label>
                          <Input
                            id={`last-${row.id}`}
                            name="lastName"
                            defaultValue={row.lastName ?? ""}
                            className="h-8 w-36"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`email-${row.id}`}>Email</Label>
                          <Input
                            id={`email-${row.id}`}
                            name="email"
                            type="email"
                            defaultValue={row.email ?? ""}
                            className="h-8 w-56"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`res-${row.id}`}>Resolution</Label>
                          <select
                            id={`res-${row.id}`}
                            name="resolution"
                            defaultValue={row.resolution}
                            className="h-8 rounded-md border border-border bg-background px-2 text-sm"
                          >
                            {RESOLUTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <Button
                          type="submit"
                          size="sm"
                          disabled={updatePending}
                        >
                          {updatePending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : null}
                          {updatePending ? "Saving…" : "Save"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditingId(null)}
                        >
                          Cancel
                        </Button>
                      </form>
                    </TableCell>
                  </TableRow>
                ) : (
                  <TableRow key={row.id}>
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label={`Select row ${row.rowNumber}`}
                        checked={selected.has(row.id)}
                        onChange={() => toggle(row.id)}
                        disabled={disabled}
                      />
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {row.rowNumber}
                    </TableCell>
                    <TableCell>{row.firstName ?? "—"}</TableCell>
                    <TableCell>{row.lastName ?? "—"}</TableCell>
                    <TableCell>{row.email ?? "—"}</TableCell>
                    <TableCell className="text-xs">
                      {row.duplicateKind ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.validationErrors.length === 0
                        ? "—"
                        : row.validationErrors
                            .map((error) => error.message)
                            .join("; ")}
                    </TableCell>
                    <TableCell className="text-xs">{row.resolution}</TableCell>
                    <TableCell>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditingId(row.id)}
                        disabled={disabled}
                      >
                        Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ),
              )
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
