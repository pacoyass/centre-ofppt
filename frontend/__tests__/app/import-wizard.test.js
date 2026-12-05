import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The import wizard — `implementation_roadmap.md` item 3.8, second slice.
 *
 * Source-level contract assertions, matching the style already used by
 * `auth-features.test.js`. They pin the wiring that is easy to lose silently: an
 * inline-edit form that forgets the row id, a bulk bar that forgets to send the
 * ids it selected, an acknowledgement that is rendered but never sent, or a
 * mapping control that would promise a write the API does not offer.
 *
 * Behaviour that needs a browser — a click, an `useActionState` transition — is
 * covered by `imports-actions.test.js` at the action boundary instead, where the
 * parsing can actually be exercised.
 */
const root = path.resolve(import.meta.dirname, "..", "..");
const WIZARD = "app/teacher/classes/[classId]/import";

/** Strips block and line comments so a doc comment cannot satisfy an assertion. */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^[ \t]*\/\/.*$/gm, "");
}

const source = (relative) =>
  stripComments(fs.readFileSync(path.resolve(root, relative), "utf8"));

const client = () => source(`${WIZARD}/ImportClient.jsx`);
const table = () => source(`${WIZARD}/ImportRowsTable.jsx`);
const page = () => source(`${WIZARD}/page.jsx`);

describe("the wizard is reachable", () => {
  it("is a route under the teacher class, behind the teacher gate", () => {
    const text = page();

    expect(text).toContain("requireRole(user, [ROLES.TEACHER])");
    expect(text).toContain('redirect("/auth/login")');
    // A batch owned by another teacher answers 404, so it is `notFound()`, never a
    // distinguishable error.
    expect(text).toContain("notFound()");
  });

  it("reads the batch from the URL rather than holding it in memory", () => {
    // The Server Action cannot redirect to a URL it learns at runtime, so the id
    // has to survive a reload.
    expect(page()).toContain("searchParams");
    expect(page()).toContain("batchId");
    expect(page()).toContain("fetchImportBatch");
  });
});

describe("inline row editing", () => {
  it("sends the row id it is editing", () => {
    const text = table();

    expect(text).toContain("updateImportRow");
    expect(text).toContain('name="rowId"');
    expect(text).toContain('name="batchId"');
    expect(text).toContain('name="classGroupId"');
  });

  it("carries every editable field", () => {
    // A missing field would silently blank it: the action sends only what the form
    // holds, so an absent input means "unchanged", not "empty".
    for (const field of ["firstName", "lastName", "email", "resolution"]) {
      expect(table(), field).toContain(`name="${field}"`);
    }
  });

  it("offers only settable resolutions, never PENDING", () => {
    const text = table();
    const options = text.match(/value: "([A-Z_]+)"/g) ?? [];

    expect(options.join(" ")).not.toContain("PENDING");
    expect(options.join(" ")).toContain("SKIP");
  });
});

describe("the duplicates panel and bulk resolution", () => {
  it("filters by the duplicate kinds the backend classifies", () => {
    const text = table();

    for (const kind of ["IN_FILE", "EXISTING_STUDENT", "ALREADY_ENROLLED"]) {
      expect(text, kind).toContain(kind);
    }
    expect(text).toContain("duplicateKind");
  });

  it("sends one id per selected row", () => {
    expect(table()).toContain('name="rowIds"');
    expect(table()).toContain("bulkResolveImportRows");
  });

  it("only offers a bulk action when something is selected", () => {
    // The bar is rendered conditionally; an always-mounted form with no ids would
    // be rejected by the backend on every render.
    expect(table()).toMatch(/selectedVisible\.length > 0 \?/);
  });
});

describe("the confirmation summary", () => {
  it("is a gate, not a direct submit", () => {
    const text = client();

    // The confirm button opens the dialog; the dialog holds the confirm form.
    expect(text).toContain("setSummaryOpen(true)");

    // Slice 9 replaced a hand-rolled `<div role="dialog">` with the shared Radix
    // `Dialog`. That primitive supplies `role="dialog"`, `aria-modal`, the focus
    // trap and Escape at runtime, so the literal attribute no longer appears in
    // this file — asserting it would pin the old implementation instead of the
    // behaviour. What is pinned is the same intent, plus the ordering that makes
    // it a gate: the confirm form must sit INSIDE the dialog content.
    expect(text).toContain("<Dialog");
    expect(text).toContain("<DialogContent");
    expect(text).toContain("<DialogTitle");
    expect(text).toContain("action={confirmAction}");
    // `indexOf("confirmAction")` alone would match the `useActionState`
    // destructuring near the top of the file, so the form is located by its
    // `action` attribute — the thing that actually submits.
    expect(text.indexOf("action={confirmAction}")).toBeGreaterThan(
      text.indexOf("<DialogContent"),
    );
  });

  it("sends the acknowledgement it asked for", () => {
    const text = client();

    expect(text).toContain('name="acknowledgeSkipped"');
    // Acknowledging is required only when there is something to acknowledge.
    expect(text).toContain("needsAcknowledgement && !acknowledged");
  });

  it("shows the counts the backend reported, not a re-derivation", () => {
    const text = client();

    expect(text).toContain("batch.totalRows");
    expect(text).toContain("batch.validRows");
    expect(text).toContain("batch.invalidRows");
  });
});

describe("the one-time credentials", () => {
  it("are dropped when the panel is dismissed", () => {
    const text = client();

    expect(text).toContain("setCredentials(null)");
    // Nothing persists them: no localStorage, no sessionStorage, no cookie.
    for (const storage of [
      "localStorage",
      "sessionStorage",
      "document.cookie",
    ]) {
      expect(text, storage).not.toContain(storage);
    }
  });

  it("warn that they cannot be shown again", () => {
    expect(client()).toMatch(/cannot be shown\s+again/i);
  });
});

describe("the mapping stays read-only", () => {
  it("renders detectedColumns without any input bound to it", () => {
    const text = client();

    expect(text).toContain("detectedColumns");
    // No editable mapping anywhere: there is no endpoint to save it to, and a
    // control that cannot save is a lie rendered as a form.
    expect(text).not.toMatch(/name="detectedColumns"/);
    expect(text).toMatch(/cannot\s+be changed here/i);
  });
});

describe("the settled batch is not editable", () => {
  it("disables the row table once the batch leaves PARSED", () => {
    const text = client();

    expect(text).toContain('batch.status !== "PARSED"');
    expect(text).toContain("disabled={isSettled}");
    expect(table()).toContain("disabled");
  });
});
