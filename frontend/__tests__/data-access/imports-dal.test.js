import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The imports DAL — `api_contracts.md` § 4, `credential_handoff_contract.md`.
 *
 * The transport is replaced, not exercised: `api-client.test.js` owns the
 * envelope, the headers and the CSRF retry. What is unproven here is the DAL's own
 * policy — what it refuses before a request, how it reads a 404, and — the one
 * case that matters most — what a repeat confirm means.
 */
vi.mock("server-only", () => ({}));

vi.mock("@/lib/actions", () => ({
  getCsrfConfig: () => ({ csrfToken: "csrf", cookieHeader: "ps-anon-id=abc" }),
}));

const { verifySessionMock, apiRequestMock } = vi.hoisted(() => ({
  verifySessionMock: vi.fn(),
  apiRequestMock: vi.fn(),
}));

vi.mock("@/data-access/auth/dal", () => ({
  verifySession: verifySessionMock,
}));

vi.mock("@/data-access/api-client", async (importOriginal) => {
  const actual = await importOriginal();

  return { ...actual, apiRequest: apiRequestMock };
});

import {
  cancelImportBatchDAL,
  confirmImportBatchDAL,
  createImportBatchDAL,
  getImportBatchDAL,
  listImportRowsDAL,
  updateImportRowDAL,
} from "@/data-access/imports/dal";

const BATCH_ID = "b1";
const CLASS_ID = "c1";

const BATCH_PAYLOAD = {
  id: BATCH_ID,
  classGroupId: CLASS_ID,
  fileName: "liste.csv",
  fileType: "CSV",
  status: "PARSED",
  expiresAt: "2026-11-01T12:00:00.000Z",
  totalRows: 2,
  validRows: 1,
  invalidRows: 1,
  detectedColumns: { firstName: "Prénom" },
};

const ok = (data) => ({
  ok: true,
  status: 200,
  data,
  message: null,
  error: null,
});
const fail = (status, message, extra = {}) => ({
  ok: false,
  status,
  data: null,
  message,
  error: { message, status, errors: [] },
  ...extra,
});

const authenticated = () =>
  verifySessionMock.mockResolvedValue({
    isAuth: true,
    accessToken: "access-token",
  });

beforeEach(() => {
  vi.clearAllMocks();
  authenticated();
});

describe("createImportBatchDAL", () => {
  const makeFile = () =>
    new File([Buffer.from("Nom\nEl Amrani\n")], "liste.csv", {
      type: "text/csv",
    });

  it("sends multipart, with the class field and the file", async () => {
    apiRequestMock.mockResolvedValue(
      ok({ batch: { ...BATCH_PAYLOAD, preview: [], previewTruncated: false } }),
    );

    const result = await createImportBatchDAL({
      classGroupId: CLASS_ID,
      file: makeFile(),
    });

    expect(result.success).toBe(true);
    expect(result.batch.id).toBe(BATCH_ID);

    const [, options] = apiRequestMock.mock.calls[0];
    expect(options.method).toBe("POST");
    // The body must stay a `FormData`: `apiRequest` forwards it untouched so
    // `fetch` sets the multipart boundary itself.
    expect(options.body).toBeInstanceOf(FormData);
    expect(options.body.get("classGroupId")).toBe(CLASS_ID);
    expect(options.body.get("file")).toBeInstanceOf(File);
    expect(options.headers["X-CSRF-Token"]).toBe("csrf");
  });

  it("refuses before sending when no file was chosen", async () => {
    const result = await createImportBatchDAL({
      classGroupId: CLASS_ID,
      file: undefined,
    });

    expect(result.success).toBe(false);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("refuses an empty file", async () => {
    const empty = new File([], "liste.csv", { type: "text/csv" });

    const result = await createImportBatchDAL({
      classGroupId: CLASS_ID,
      file: empty,
    });

    expect(result.success).toBe(false);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("maps the preview rows", async () => {
    apiRequestMock.mockResolvedValue(
      ok({
        batch: {
          ...BATCH_PAYLOAD,
          previewTruncated: true,
          preview: [
            { rowNumber: 2, firstName: "Yassine", validationErrors: [] },
          ],
        },
      }),
    );

    const result = await createImportBatchDAL({
      classGroupId: CLASS_ID,
      file: makeFile(),
    });

    expect(result.preview).toHaveLength(1);
    expect(result.preview[0].rowNumber).toBe(2);
    expect(result.previewTruncated).toBe(true);
  });

  it("answers unauthenticated without sending", async () => {
    verifySessionMock.mockResolvedValue({ isAuth: false, accessToken: null });

    const result = await createImportBatchDAL({
      classGroupId: CLASS_ID,
      file: makeFile(),
    });

    expect(result.success).toBe(false);
    expect(result.message).toMatch(/session/i);
    expect(apiRequestMock).not.toHaveBeenCalled();
  });
});

describe("getImportBatchDAL", () => {
  it("returns the mapped batch", async () => {
    apiRequestMock.mockResolvedValue(ok({ batch: BATCH_PAYLOAD }));

    const result = await getImportBatchDAL(BATCH_ID);

    expect(result.state).toBe("ok");
    expect(result.batch.id).toBe(BATCH_ID);
  });

  it("treats a 404 as not-found — the same answer for missing and foreign", async () => {
    apiRequestMock.mockResolvedValue(fail(404, "Import batch not found"));

    const result = await getImportBatchDAL(BATCH_ID);

    expect(result.state).toBe("not-found");
    expect(result.batch).toBeNull();
  });

  it("distinguishes a transport failure from a missing batch", async () => {
    apiRequestMock.mockResolvedValue(fail(503, "Service unavailable"));

    expect((await getImportBatchDAL(BATCH_ID)).state).toBe("error");
  });

  it("answers not-found for an empty id without sending", async () => {
    expect((await getImportBatchDAL("")).state).toBe("not-found");
    expect(apiRequestMock).not.toHaveBeenCalled();
  });
});

describe("listImportRowsDAL", () => {
  it("serialises only the filters it was given", async () => {
    apiRequestMock.mockResolvedValue(ok({ items: [], total: 0 }));

    await listImportRowsDAL(BATCH_ID, { resolution: "SKIP", page: 2 });

    const [path] = apiRequestMock.mock.calls[0];
    expect(path).toBe(`/imports/${BATCH_ID}/rows?resolution=SKIP&page=2`);
  });

  it("sends no query string when there are no filters", async () => {
    apiRequestMock.mockResolvedValue(ok({ items: [] }));

    await listImportRowsDAL(BATCH_ID);

    expect(apiRequestMock.mock.calls[0][0]).toBe(`/imports/${BATCH_ID}/rows`);
  });

  it("maps the page and its rows", async () => {
    apiRequestMock.mockResolvedValue(
      ok({
        items: [{ id: "r1", rowNumber: 2, resolution: "SKIP" }],
        total: 1,
        page: 1,
        limit: 50,
      }),
    );

    const result = await listImportRowsDAL(BATCH_ID);

    expect(result.state).toBe("ok");
    expect(result.rows.items).toHaveLength(1);
    expect(result.rows.total).toBe(1);
  });
});

describe("updateImportRowDAL", () => {
  it("returns the field errors a refusal carries", async () => {
    apiRequestMock.mockResolvedValue({
      ok: false,
      status: 400,
      data: null,
      message: "This resolution is not allowed for this row.",
      error: {
        message: "This resolution is not allowed for this row.",
        status: 400,
        errors: [{ field: "resolution", message: "Not allowed" }],
      },
    });

    const result = await updateImportRowDAL(BATCH_ID, "r1", {
      resolution: "CREATE",
    });

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([
      { field: "resolution", message: "Not allowed" },
    ]);
  });
});

describe("confirmImportBatchDAL", () => {
  const CREDENTIALS = [
    {
      rowNumber: 2,
      studentProfileId: "s1",
      studentNumber: "STU-1",
      email: "y@ofppt.ma",
      temporaryPassword: "Tmp-0ne-T1me",
    },
  ];

  it("returns the one-time credentials on the first confirm", async () => {
    apiRequestMock.mockResolvedValue(
      ok({
        alreadyConfirmed: false,
        batch: { ...BATCH_PAYLOAD, status: "CONFIRMED" },
        failures: [],
        credentials: CREDENTIALS,
      }),
    );

    const result = await confirmImportBatchDAL(BATCH_ID, {
      acknowledgeSkipped: true,
    });

    expect(result.success).toBe(true);
    expect(result.credentials).toEqual(CREDENTIALS);
    expect(result.alreadyConfirmed).toBe(false);

    const [, options] = apiRequestMock.mock.calls[0];
    expect(options.body).toEqual({ acknowledgeSkipped: true });
  });

  it("turns 409 IMPORT_BATCH_CONFIRMED into a successful read, without credentials", async () => {
    // The contract's idempotency: a client that lost the first response must still
    // be able to show the stored counts. It must never be handed the passwords
    // again, and it must not be told "the request failed" either — both would be
    // wrong in opposite directions.
    apiRequestMock.mockResolvedValue({
      ok: false,
      status: 409,
      data: {
        code: "IMPORT_BATCH_CONFIRMED",
        data: {
          alreadyConfirmed: true,
          batch: { ...BATCH_PAYLOAD, status: "CONFIRMED", createdCount: 28 },
          failures: [],
        },
      },
      message: "This batch has already been confirmed",
      error: { message: "already confirmed", status: 409, errors: [] },
    });

    const result = await confirmImportBatchDAL(BATCH_ID);

    expect(result.success).toBe(true);
    expect(result.alreadyConfirmed).toBe(true);
    expect(result.credentials).toEqual([]);
    expect(result.batch.createdCount).toBe(28);
    expect(result.message).toMatch(/cannot be shown again/i);
  });

  it("keeps a different 409 an error", async () => {
    // `IMPORT_BATCH_EXPIRED` and `CLASS_ARCHIVED` also answer 409. Only the
    // idempotency code is a success.
    apiRequestMock.mockResolvedValue({
      ok: false,
      status: 409,
      data: { code: "IMPORT_BATCH_EXPIRED" },
      message: "The batch has expired",
      error: { message: "expired", status: 409, errors: [] },
    });

    const result = await confirmImportBatchDAL(BATCH_ID);

    expect(result.success).toBe(false);
    expect(result.status).toBe(409);
  });

  it("keeps a 400 an error", async () => {
    apiRequestMock.mockResolvedValue(
      fail(400, "Some rows were skipped and not acknowledged."),
    );

    expect((await confirmImportBatchDAL(BATCH_ID)).success).toBe(false);
  });
});

describe("cancelImportBatchDAL", () => {
  it("returns the cancelled batch", async () => {
    apiRequestMock.mockResolvedValue(
      ok({ batch: { ...BATCH_PAYLOAD, status: "CANCELLED" } }),
    );

    const result = await cancelImportBatchDAL(BATCH_ID);

    expect(result.success).toBe(true);
    expect(result.batch.status).toBe("CANCELLED");
    expect(apiRequestMock.mock.calls[0][0]).toBe(`/imports/${BATCH_ID}/cancel`);
  });
});

describe("every operation refuses an expired session before sending", () => {
  it("does not reach the API at all", async () => {
    verifySessionMock.mockResolvedValue({ isAuth: false, accessToken: null });

    const results = await Promise.all([
      getImportBatchDAL(BATCH_ID),
      listImportRowsDAL(BATCH_ID),
      updateImportRowDAL(BATCH_ID, "r1", { firstName: "A" }),
      confirmImportBatchDAL(BATCH_ID),
      cancelImportBatchDAL(BATCH_ID),
    ]);

    expect(results[0].state).toBe("unauthenticated");
    expect(results[1].state).toBe("unauthenticated");
    for (const result of results.slice(2)) {
      expect(result.success).toBe(false);
    }
    expect(apiRequestMock).not.toHaveBeenCalled();
  });
});
