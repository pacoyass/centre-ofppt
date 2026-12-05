import { describe, expect, it, vi } from "vitest";

/**
 * Import DTO mappers — the security boundary between the Express payload and the
 * UI (AGENTS.md Data Security Rules, rule 2).
 *
 * Two things are proved here that a rendering test could not: that an unmapped
 * backend field cannot reach a component, and that `temporaryPassword` travels
 * through **one** mapper only.
 */
vi.mock("server-only", () => ({}));

import {
  mapToImportBatchDTO,
  mapToImportConfirmDTO,
  mapToImportedCredentialDTO,
  mapToImportPreviewRowDTO,
  mapToImportRowDTO,
  mapToImportRowsPageDTO,
} from "@/data-access/imports/dto";

const BATCH = {
  id: "b1",
  classGroupId: "c1",
  fileName: "liste.csv",
  fileType: "CSV",
  status: "PARSED",
  expiresAt: "2026-11-01T12:00:00.000Z",
  confirmedAt: null,
  totalRows: 34,
  validRows: 31,
  invalidRows: 3,
  createdCount: null,
  enrolledCount: null,
  skippedCount: null,
  failedCount: 0,
  detectedColumns: { firstName: "Prénom", lastName: "Nom" },
  // Fields the backend holds internally and no screen may see.
  summary: { tempFile: "9b1f….csv", detectedColumns: {} },
  fileSha256: "abc123",
};

const ROW = {
  id: "r1",
  rowNumber: 2,
  firstName: "Yassine",
  lastName: "El Amrani",
  email: "y@ofppt.ma",
  studentNumber: null,
  validationErrors: [{ field: "email", code: "INVALID", message: "Bad email" }],
  duplicateKind: "IN_FILE",
  resolution: "SKIP",
  outcome: null,
  raw: { cells: ["Yassine", "El Amrani"] },
};

describe("mapToImportBatchDTO", () => {
  it("maps every documented field", () => {
    const dto = mapToImportBatchDTO(BATCH);

    expect(dto).toEqual({
      id: "b1",
      classGroupId: "c1",
      fileName: "liste.csv",
      fileType: "CSV",
      status: "PARSED",
      expiresAt: "2026-11-01T12:00:00.000Z",
      confirmedAt: null,
      totalRows: 34,
      validRows: 31,
      invalidRows: 3,
      createdCount: null,
      enrolledCount: null,
      skippedCount: null,
      failedCount: 0,
      detectedColumns: { firstName: "Prénom", lastName: "Nom" },
    });
  });

  it("never exposes the staging file name or the content hash", () => {
    // `summary.tempFile` is a path fragment and `fileSha256` a fingerprint; neither
    // is published by the contract, and mapping either would make it reachable the
    // moment the backend started sending it.
    const dto = mapToImportBatchDTO(BATCH);
    const serialized = JSON.stringify(dto);

    expect(serialized).not.toContain("9b1f");
    expect(serialized).not.toContain("abc123");
    expect(dto).not.toHaveProperty("summary");
    expect(dto).not.toHaveProperty("fileSha256");
  });

  it("returns null when the batch has no id", () => {
    expect(mapToImportBatchDTO(null)).toBeNull();
    expect(mapToImportBatchDTO({})).toBeNull();
  });

  it("keeps the enums stable rather than passing an unknown value through", () => {
    const dto = mapToImportBatchDTO({
      ...BATCH,
      status: "SOMETHING_NEW",
      fileType: "XLSX",
    });

    expect(dto.status).toBe("PARSED");
    expect(dto.fileType).toBe("CSV");
  });

  it("turns a malformed counter into 0, never NaN", () => {
    const dto = mapToImportBatchDTO({
      ...BATCH,
      totalRows: "34",
      validRows: undefined,
    });

    expect(dto.totalRows).toBe(0);
    expect(dto.validRows).toBe(0);
  });
});

describe("mapToImportPreviewRowDTO", () => {
  it("has no id — the row is not persisted yet", () => {
    const dto = mapToImportPreviewRowDTO(ROW);

    expect(dto).not.toHaveProperty("id");
    expect(dto).not.toHaveProperty("outcome");
    expect(dto.rowNumber).toBe(2);
  });

  it("maps only the three validation-error fields", () => {
    const dto = mapToImportPreviewRowDTO({
      ...ROW,
      validationErrors: [
        { field: "email", code: "INVALID", message: "Bad", internalTrace: "x" },
      ],
    });

    expect(dto.validationErrors).toEqual([
      { field: "email", code: "INVALID", message: "Bad" },
    ]);
  });

  it("nulls an absent duplicateKind instead of inventing NONE", () => {
    // `null` means "not classified"; `NONE` means "classified as no duplicate".
    expect(
      mapToImportPreviewRowDTO({ ...ROW, duplicateKind: null }).duplicateKind,
    ).toBeNull();
  });
});

describe("mapToImportRowDTO", () => {
  it("carries raw and outcome", () => {
    const dto = mapToImportRowDTO(ROW);

    expect(dto.raw).toEqual({ cells: ["Yassine", "El Amrani"] });
    expect(dto.outcome).toBeNull();
    expect(dto.id).toBe("r1");
  });

  it("keeps an unknown outcome out of the UI", () => {
    const dto = mapToImportRowDTO({ ...ROW, outcome: "EXPLODED" });

    expect(dto.outcome).toBe("CREATED");
  });

  it("returns null without an id", () => {
    expect(mapToImportRowDTO({ rowNumber: 1 })).toBeNull();
  });
});

describe("mapToImportRowsPageDTO", () => {
  it("drops unmappable rows and keeps the paging numbers", () => {
    const page = mapToImportRowsPageDTO({
      items: [ROW, null, { rowNumber: 9 }],
      total: 34,
      page: 2,
      limit: 50,
    });

    expect(page.items).toHaveLength(1);
    expect(page).toMatchObject({ total: 34, page: 2, limit: 50 });
  });

  it("defaults to the first page when the numbers are missing", () => {
    expect(mapToImportRowsPageDTO({})).toEqual({
      items: [],
      total: 0,
      page: 1,
      limit: 50,
    });
  });
});

describe("the credential handoff", () => {
  const CREDENTIAL = {
    rowNumber: 2,
    studentProfileId: "s1",
    studentNumber: "STU-7K4M2QC9",
    email: "y@ofppt.ma",
    temporaryPassword: "Tmp-0ne-T1me",
  };

  it("maps the plaintext in exactly one mapper", () => {
    expect(mapToImportedCredentialDTO(CREDENTIAL)).toEqual(CREDENTIAL);
  });

  it("includes the credentials on the first confirm", () => {
    const dto = mapToImportConfirmDTO({
      alreadyConfirmed: false,
      batch: BATCH,
      failures: [],
      credentials: [CREDENTIAL],
    });

    expect(dto.credentials).toEqual([CREDENTIAL]);
    expect(dto.alreadyConfirmed).toBe(false);
  });

  it("omits them on the repeat, and does not render them as an empty success", () => {
    // `includeCredentials: false` is the repeat branch: mapping it to `[]` would
    // read as "no student was created" rather than "the view is not repeatable".
    const dto = mapToImportConfirmDTO(
      { alreadyConfirmed: true, batch: BATCH, failures: [] },
      { includeCredentials: false },
    );

    expect(dto).not.toHaveProperty("credentials");
    expect(dto.alreadyConfirmed).toBe(true);
  });

  it("reports the failure count, not the failure rows", () => {
    const dto = mapToImportConfirmDTO({
      alreadyConfirmed: false,
      batch: BATCH,
      failures: [{ rowId: "r1" }, { rowId: "r2" }],
      credentials: [],
    });

    expect(dto.failures).toBe(2);
  });

  it("no other mapper can carry a temporary password", () => {
    for (const dto of [
      mapToImportBatchDTO(BATCH),
      mapToImportPreviewRowDTO(ROW),
      mapToImportRowDTO(ROW),
      mapToImportRowsPageDTO({ items: [ROW] }),
    ]) {
      expect(JSON.stringify(dto)).not.toContain("Tmp-0ne-T1me");
    }
  });
});
