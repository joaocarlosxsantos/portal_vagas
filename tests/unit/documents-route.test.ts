import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const DOC_UUID = "22222222-2222-4222-8222-222222222222";
const JOB_UUID = "33333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  assertAllowedMutationOrigin: vi.fn(),
  assertRequestCsrf: vi.fn(),
  enforceAuthenticatedUserRateLimit: vi.fn(),
  enforceAuthenticatedUserReadRateLimit: vi.fn(),
  listDocuments: vi.fn(),
  getDocumentById: vi.fn(),
  createDocument: vi.fn(),
  updateDocument: vi.fn(),
  deleteDocument: vi.fn(),
  getDocumentGenerationContext: vi.fn(),
  getProfileByUserId: vi.fn(),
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
  enforceAuthenticatedUserRateLimit: mocks.enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit:
    mocks.enforceAuthenticatedUserReadRateLimit,
}));

vi.mock("@/db/repositories/documents", () => ({
  listDocuments: mocks.listDocuments,
  getDocumentById: mocks.getDocumentById,
  createDocument: mocks.createDocument,
  updateDocument: mocks.updateDocument,
  deleteDocument: mocks.deleteDocument,
  getDocumentGenerationContext: mocks.getDocumentGenerationContext,
}));

vi.mock("@/db/repositories/profiles", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
}));

import { GET as listRoute, POST as createRoute } from "../../app/api/v1/me/documents/route";
import {
  GET as getOneRoute,
  PUT as updateRoute,
  DELETE as deleteRoute,
} from "../../app/api/v1/me/documents/[id]/route";

const SAMPLE_DOC = {
  id: DOC_UUID,
  userId: USER_UUID,
  jobId: JOB_UUID,
  kind: "resume" as const,
  title: "Currículo — Backend",
  content: "# Maria",
  version: 1,
  createdAt: "2026-12-21T12:00:00.000Z",
  updatedAt: "2026-12-21T12:00:00.000Z",
};

describe("API /api/v1/me/documents e /api/v1/me/documents/[id]", () => {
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
    mocks.enforceAuthenticatedUserRateLimit.mockResolvedValue(undefined);
    mocks.enforceAuthenticatedUserReadRateLimit.mockResolvedValue(undefined);
  });

  it("retorna 401 sem sessão", async () => {
    mocks.requireSession.mockRejectedValue(new UnauthorizedError());

    const res = await listRoute(
      new Request("http://localhost:3000/api/v1/me/documents", { method: "GET" })
    );
    expect(res.status).toBe(401);
  });

  it("retorna 403 quando CSRF ou Origin falha em POST/PUT/DELETE", async () => {
    mocks.assertRequestCsrf.mockImplementationOnce(() => {
      throw new ForbiddenError("CSRF inválido.");
    });

    const postRes = await createRoute(
      new Request("http://localhost:3000/api/v1/me/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "resume", title: "CV", content: "Txt" }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mocks.createDocument).not.toHaveBeenCalled();

    mocks.assertAllowedMutationOrigin.mockImplementationOnce(() => {
      throw new ForbiddenError("Origin inválido.");
    });

    const delRes = await deleteRoute(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_UUID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: DOC_UUID }) }
    );
    expect(delRes.status).toBe(403);
    expect(mocks.deleteDocument).not.toHaveBeenCalled();
  });

  it("retorna 400 para UUID inválido ou payload inválido sem vazar dados", async () => {
    const badIdRes = await getOneRoute(
      new Request("http://localhost:3000/api/v1/me/documents/not-a-uuid", {
        method: "GET",
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(badIdRes.status).toBe(400);

    const badBodyRes = await createRoute(
      new Request("http://localhost:3000/api/v1/me/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "invalid_kind",
          title: "SegredoPII",
          content: "ConteudoPII",
        }),
      })
    );
    expect(badBodyRes.status).toBe(400);
    const text = await badBodyRes.text();
    expect(text).not.toContain("SegredoPII");
    expect(text).not.toContain("ConteudoPII");
  });

  it("gera documento em POST (201), lê em GET (200), incrementa versão em PUT (200) e remove em DELETE (200)", async () => {
    mocks.getProfileByUserId.mockResolvedValue({
      ...EMPTY_PROFILE,
      headline: "Backend Engineer",
      skills: [{ name: "TypeScript", years: 5 }],
      updatedAt: null,
    });
    mocks.getDocumentGenerationContext.mockResolvedValue({
      userName: "Ana Dev",
      jobFound: true,
      job: {
        id: JOB_UUID,
        title: "Backend TypeScript",
        company: "Acme",
        descriptionText: "TypeScript",
        stackTags: ["typescript"],
      },
    });
    mocks.createDocument.mockResolvedValue(SAMPLE_DOC);

    const postRes = await createRoute(
      new Request("http://localhost:3000/api/v1/me/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          generate: true,
          kind: "resume",
          jobId: JOB_UUID,
          locale: "pt-BR",
        }),
      })
    );
    expect(postRes.status).toBe(201);
    expect(postRes.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDocument).toHaveBeenCalledTimes(1);

    mocks.getDocumentById.mockResolvedValue(SAMPLE_DOC);
    const getRes = await getOneRoute(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_UUID}`, {
        method: "GET",
      }),
      { params: Promise.resolve({ id: DOC_UUID }) }
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ document: SAMPLE_DOC });

    const updatedDoc = { ...SAMPLE_DOC, version: 2, title: "CV Editado" };
    mocks.updateDocument.mockResolvedValue(updatedDoc);
    const putRes = await updateRoute(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_UUID}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "CV Editado" }),
      }),
      { params: Promise.resolve({ id: DOC_UUID }) }
    );
    expect(putRes.status).toBe(200);
    expect((await putRes.json()).document.version).toBe(2);

    mocks.deleteDocument.mockResolvedValue(true);
    const delRes = await deleteRoute(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_UUID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: DOC_UUID }) }
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, id: DOC_UUID });
  });

  it("retorna 404 quando documento não existe", async () => {
    mocks.getDocumentById.mockResolvedValue(null);
    const res = await getOneRoute(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_UUID}`, {
        method: "GET",
      }),
      { params: Promise.resolve({ id: DOC_UUID }) }
    );
    expect(res.status).toBe(404);
  });
});
