import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Import Server Actions — the `(prevState, formData)` boundary.
 *
 * The DAL is replaced: what these actions add on top of it is the parsing of
 * `FormData` and the refusals that must happen before a request is made. The
 * backend stays authoritative, so a rule rejected there is returned verbatim
 * rather than re-implemented here.
 */
vi.mock("server-only", () => ({}));

const { dalMock, revalidatePathMock } = vi.hoisted(() => ({
  dalMock: {
    createImportBatchDAL: vi.fn(),
    updateImportRowDAL: vi.fn(),
    bulkResolveImportRowsDAL: vi.fn(),
    confirmImportBatchDAL: vi.fn(),
    cancelImportBatchDAL: vi.fn(),
    getImportBatchDAL: vi.fn(),
    listImportRowsDAL: vi.fn(),
  },
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/data-access/imports/dal", () => dalMock);
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import {
  bulkResolveImportRows,
  cancelImportBatch,
  confirmImportBatch,
  createImportBatch,
  updateImportRow,
} from "@/actions/imports";

const CLASS_ID = "c1";
const BATCH_ID = "b1";
const ROW_ID = "r1";

const form = (entries) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    if (Array.isArray(value)) {
      for (const item of value) data.append(key, item);
    } else {
      data.append(key, value);
    }
  }
  return data;
};

const file = () =>
  new File([Buffer.from("Nom\nEl Amrani\n")], "liste.csv", {
    type: "text/csv",
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createImportBatch", () => {
  it("refuses a file that is not a CSV or PDF before sending", async () => {
    const result = await createImportBatch(
      null,
      form({ classGroupId: CLASS_ID, file: new File(["x"], "liste.xlsx") }),
    );

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/\.csv and \.pdf/i);
    expect(dalMock.createImportBatchDAL).not.toHaveBeenCalled();
  });

  it("refuses an oversized file before sending", async () => {
    // 6 MiB of bytes, above the 5 MiB hint. The backend enforces the real limit;
    // this only saves the upload.
    const big = new File([Buffer.alloc(6 * 1024 * 1024, 0x61)], "liste.csv", {
      type: "text/csv",
    });

    const result = await createImportBatch(
      null,
      form({ classGroupId: CLASS_ID, file: big }),
    );

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/5 MB/);
    expect(dalMock.createImportBatchDAL).not.toHaveBeenCalled();
  });

  it("refuses a missing class", async () => {
    const result = await createImportBatch(null, form({ file: file() }));

    expect(result.success).toBe(false);
    expect(dalMock.createImportBatchDAL).not.toHaveBeenCalled();
  });

  it("forwards a valid upload and returns the batch id", async () => {
    dalMock.createImportBatchDAL.mockResolvedValue({
      success: true,
      message: "",
      batch: { id: BATCH_ID },
      preview: [{ rowNumber: 2 }],
      previewTruncated: false,
    });

    const result = await createImportBatch(
      null,
      form({ classGroupId: CLASS_ID, file: file() }),
    );

    expect(result.success).toBe(true);
    expect(result.batchId).toBe(BATCH_ID);
    expect(result.preview).toHaveLength(1);
    // Both the import screen and the class it belongs to go stale.
    expect(revalidatePathMock).toHaveBeenCalledWith(
      `/teacher/classes/${CLASS_ID}/import`,
    );
    expect(revalidatePathMock).toHaveBeenCalledWith(
      `/teacher/classes/${CLASS_ID}`,
    );
  });

  it("returns the DAL refusal unchanged", async () => {
    dalMock.createImportBatchDAL.mockResolvedValue({
      success: false,
      message: "Only CSV and PDF files are allowed",
    });

    const result = await createImportBatch(
      null,
      form({ classGroupId: CLASS_ID, file: file() }),
    );

    expect(result.message).toBe("Only CSV and PDF files are allowed");
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});

describe("updateImportRow", () => {
  it("sends only the fields the form carried", async () => {
    dalMock.updateImportRowDAL.mockResolvedValue({
      success: true,
      row: { id: ROW_ID },
      batch: { id: BATCH_ID },
    });

    await updateImportRow(
      null,
      form({
        batchId: BATCH_ID,
        rowId: ROW_ID,
        classGroupId: CLASS_ID,
        firstName: "Yassine",
      }),
    );

    expect(dalMock.updateImportRowDAL).toHaveBeenCalledWith(BATCH_ID, ROW_ID, {
      firstName: "Yassine",
    });
  });

  it("clears a field with an empty input rather than omitting it", async () => {
    dalMock.updateImportRowDAL.mockResolvedValue({ success: true });

    await updateImportRow(
      null,
      form({ batchId: BATCH_ID, rowId: ROW_ID, email: "" }),
    );

    expect(dalMock.updateImportRowDAL).toHaveBeenCalledWith(BATCH_ID, ROW_ID, {
      email: null,
    });
  });

  it("refuses PENDING before sending", async () => {
    // It is a stored default, never something a client may set.
    const result = await updateImportRow(
      null,
      form({ batchId: BATCH_ID, rowId: ROW_ID, resolution: "PENDING" }),
    );

    expect(result.success).toBe(false);
    expect(dalMock.updateImportRowDAL).not.toHaveBeenCalled();
  });

  it("refuses an empty change set", async () => {
    const result = await updateImportRow(
      null,
      form({ batchId: BATCH_ID, rowId: ROW_ID }),
    );

    expect(result.success).toBe(false);
    expect(dalMock.updateImportRowDAL).not.toHaveBeenCalled();
  });
});

describe("bulkResolveImportRows", () => {
  it("collects every row id", async () => {
    dalMock.bulkResolveImportRowsDAL.mockResolvedValue({
      success: true,
      updated: 2,
    });

    await bulkResolveImportRows(
      null,
      form({ batchId: BATCH_ID, resolution: "SKIP", rowIds: ["r1", "r2"] }),
    );

    expect(dalMock.bulkResolveImportRowsDAL).toHaveBeenCalledWith(BATCH_ID, {
      rowIds: ["r1", "r2"],
      resolution: "SKIP",
    });
  });

  it("refuses an empty selection", async () => {
    const result = await bulkResolveImportRows(
      null,
      form({ batchId: BATCH_ID, resolution: "SKIP" }),
    );

    expect(result.success).toBe(false);
    expect(dalMock.bulkResolveImportRowsDAL).not.toHaveBeenCalled();
  });
});

describe("confirmImportBatch", () => {
  it("passes the acknowledgement through and returns the credentials", async () => {
    const credentials = [{ rowNumber: 2, temporaryPassword: "Tmp-0ne" }];
    dalMock.confirmImportBatchDAL.mockResolvedValue({
      success: true,
      message: "",
      batch: { id: BATCH_ID, status: "CONFIRMED" },
      credentials,
      alreadyConfirmed: false,
      failures: 0,
    });

    const result = await confirmImportBatch(
      null,
      form({
        batchId: BATCH_ID,
        classGroupId: CLASS_ID,
        acknowledgeSkipped: "true",
      }),
    );

    expect(result.success).toBe(true);
    expect(result.credentials).toEqual(credentials);
    expect(dalMock.confirmImportBatchDAL).toHaveBeenCalledWith(BATCH_ID, {
      acknowledgeSkipped: true,
    });
  });

  it("defaults the acknowledgement to false when the field is absent", async () => {
    dalMock.confirmImportBatchDAL.mockResolvedValue({
      success: true,
      batch: { id: BATCH_ID },
      credentials: [],
      alreadyConfirmed: false,
      failures: 0,
    });

    await confirmImportBatch(null, form({ batchId: BATCH_ID }));

    expect(dalMock.confirmImportBatchDAL).toHaveBeenCalledWith(BATCH_ID, {
      acknowledgeSkipped: false,
    });
  });

  it("refuses without a batch id", async () => {
    const result = await confirmImportBatch(null, form({}));

    expect(result.success).toBe(false);
    expect(dalMock.confirmImportBatchDAL).not.toHaveBeenCalled();
  });
});

describe("cancelImportBatch", () => {
  it("returns a confirmation message", async () => {
    dalMock.cancelImportBatchDAL.mockResolvedValue({
      success: true,
      batch: { id: BATCH_ID, status: "CANCELLED" },
    });

    const result = await cancelImportBatch(
      null,
      form({ batchId: BATCH_ID, classGroupId: CLASS_ID }),
    );

    expect(result.success).toBe(true);
    expect(result.message).toMatch(/cancelled/i);
  });
});
