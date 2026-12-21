import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ForbiddenError,
  RateLimitError,
  UnauthorizedError,
} from "@/lib/errors";
import { USER_DATA_EXPORT_FILENAME } from "@/services/profile/data-schemas";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

const USER_UUID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  assertAllowedMutationOrigin: vi.fn(),
  assertRequestCsrf: vi.fn(),
  enforceDataExportRateLimit: vi.fn(),
  enforceDataDeleteRateLimit: vi.fn(),
  exportUserData: vi.fn(),
  deleteUserData: vi.fn(),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: mocks.requireSession,
  withAuthenticatedTransaction: mocks.withAuthenticatedTransaction,
}));

vi.mock("@/services/auth/origin", () => ({
  assertAllowedMutationOrigin: mocks.assertAllowedMutationOrigin,
}));

vi.mock("@/services/auth/csrf", () => ({
  assertRequestCsrf: mocks.assertRequestCsrf,
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceDataExportRateLimit: mocks.enforceDataExportRateLimit,
  enforceDataDeleteRateLimit: mocks.enforceDataDeleteRateLimit,
}));

vi.mock("@/db/repositories/user-data", () => ({
  exportUserData: mocks.exportUserData,
  deleteUserData: mocks.deleteUserData,
}));

import {
  GET as GET_EXPORT,
  POST as POST_EXPORT,
} from "../../app/api/v1/me/data/export/route";
import {
  DELETE as DELETE_DATA,
  GET as GET_DATA,
} from "../../app/api/v1/me/data/route";

describe("GET /api/v1/me/data/export e DELETE /api/v1/me/data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSession.mockResolvedValue({
      userId: USER_UUID,
      tokenHash: "a".repeat(64),
    });
    mocks.withAuthenticatedTransaction.mockImplementation(
      async (
        _req: Request,
        cb: (tx: unknown, ctx: { userId: string }) => Promise<unknown>
      ) => cb({}, { userId: USER_UUID })
    );
    mocks.enforceDataExportRateLimit.mockResolvedValue(undefined);
    mocks.enforceDataDeleteRateLimit.mockResolvedValue(undefined);
  });

  it("retorna 401 quando sessão está ausente em export e delete", async () => {
    mocks.requireSession.mockRejectedValue(
      new UnauthorizedError("Autenticação necessária.")
    );

    const exportRes = await GET_EXPORT(
      new Request("http://localhost:3000/api/v1/me/data/export", {
        method: "GET",
      })
    );
    expect(exportRes.status).toBe(401);

    const deleteRes = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "APAGAR" }),
      })
    );
    expect(deleteRes.status).toBe(401);
  });

  it("aplica rate limit forte em GET /api/v1/me/data/export e retorna 429 com Retry-After", async () => {
    mocks.enforceDataExportRateLimit.mockRejectedValueOnce(
      new RateLimitError(900)
    );

    const res = await GET_EXPORT(
      new Request("http://localhost:3000/api/v1/me/data/export", {
        method: "GET",
      })
    );

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("900");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.exportUserData).not.toHaveBeenCalled();
  });

  it("exporta JSON com Content-Disposition attachment e Cache-Control private, no-store", async () => {
    const payload = {
      schemaVersion: 1 as const,
      exportedAt: "2026-12-21T12:00:00.000Z",
      profile: {
        ...EMPTY_PROFILE,
        headline: "Staff Engineer",
        updatedAt: "2026-12-21T11:00:00.000Z",
      },
      documents: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          userId: USER_UUID,
          jobId: null,
          kind: "resume" as const,
          title: "Currículo Geral",
          content: "# Staff Engineer",
          version: 1,
          createdAt: "2026-12-21T11:00:00.000Z",
          updatedAt: "2026-12-21T11:00:00.000Z",
        },
      ],
    };
    mocks.exportUserData.mockResolvedValueOnce(payload);

    const res = await GET_EXPORT(
      new Request("http://localhost:3000/api/v1/me/data/export", {
        method: "GET",
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="${USER_DATA_EXPORT_FILENAME}"`
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toEqual(payload);
  });

  it("retorna 403 quando CSRF ou Origin falha em DELETE /api/v1/me/data", async () => {
    mocks.assertRequestCsrf.mockImplementationOnce(() => {
      throw new ForbiddenError("Token CSRF ausente ou inválido.");
    });

    const csrfRes = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "APAGAR" }),
      })
    );
    expect(csrfRes.status).toBe(403);
    expect(mocks.deleteUserData).not.toHaveBeenCalled();

    mocks.assertAllowedMutationOrigin.mockImplementationOnce(() => {
      throw new ForbiddenError("Origem não permitida.");
    });

    const originRes = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "APAGAR" }),
      })
    );
    expect(originRes.status).toBe(403);
    expect(mocks.deleteUserData).not.toHaveBeenCalled();
  });

  it("exige confirmação literal APAGAR no corpo de DELETE /api/v1/me/data", async () => {
    const wrongConfirm = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "apagar" }),
      })
    );
    expect(wrongConfirm.status).toBe(400);
    expect(mocks.deleteUserData).not.toHaveBeenCalled();

    const extraField = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "APAGAR", extra: true }),
      })
    );
    expect(extraField.status).toBe(400);
    expect(mocks.deleteUserData).not.toHaveBeenCalled();
  });

  it("apaga dados com confirmação APAGAR e retorna 200 private, no-store", async () => {
    mocks.deleteUserData.mockResolvedValueOnce({
      deleted: true,
      deletedProfile: true,
      deletedDocuments: 2,
    });

    const res = await DELETE_DATA(
      new Request("http://localhost:3000/api/v1/me/data", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmation: "APAGAR" }),
      })
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({
      deleted: true,
      deletedProfile: true,
      deletedDocuments: 2,
    });
  });

  it("retorna 405 para métodos não suportados", async () => {
    const postExport = await POST_EXPORT();
    expect(postExport.status).toBe(405);

    const getData = await GET_DATA();
    expect(getData.status).toBe(405);
  });
});
