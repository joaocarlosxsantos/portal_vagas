import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

const USER_UUID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  assertAllowedMutationOrigin: vi.fn(),
  assertRequestCsrf: vi.fn(),
  enforceAuthenticatedUserRateLimit: vi.fn(),
  enforceAuthenticatedUserReadRateLimit: vi.fn(),
  getProfileByUserId: vi.fn(),
  upsertProfile: vi.fn(),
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

vi.mock("@/db/repositories/profiles", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
  upsertProfile: mocks.upsertProfile,
}));

import { GET, PUT } from "../../app/api/v1/me/profile/route";

describe("GET/PUT /api/v1/me/profile", () => {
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

  it("retorna 401 quando sessão está ausente em GET e PUT", async () => {
    mocks.requireSession.mockRejectedValue(
      new UnauthorizedError("Autenticação necessária.")
    );

    const getRes = await GET(
      new Request("http://localhost:3000/api/v1/me/profile", { method: "GET" })
    );
    expect(getRes.status).toBe(401);

    const putRes = await PUT(
      new Request("http://localhost:3000/api/v1/me/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(EMPTY_PROFILE),
      })
    );
    expect(putRes.status).toBe(401);
  });

  it("retorna 403 quando CSRF ou Origin falha em PUT", async () => {
    mocks.assertRequestCsrf.mockImplementationOnce(() => {
      throw new ForbiddenError("Token CSRF ausente ou inválido.");
    });

    const csrfRes = await PUT(
      new Request("http://localhost:3000/api/v1/me/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(EMPTY_PROFILE),
      })
    );
    expect(csrfRes.status).toBe(403);
    expect(mocks.upsertProfile).not.toHaveBeenCalled();

    mocks.assertAllowedMutationOrigin.mockImplementationOnce(() => {
      throw new ForbiddenError("Origem não permitida.");
    });

    const originRes = await PUT(
      new Request("http://localhost:3000/api/v1/me/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(EMPTY_PROFILE),
      })
    );
    expect(originRes.status).toBe(403);
    expect(mocks.upsertProfile).not.toHaveBeenCalled();
  });

  it("retorna 400 para payload inválido sem vazar dados do perfil", async () => {
    const res = await PUT(
      new Request("http://localhost:3000/api/v1/me/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          headline: "SegredoPII",
          links: { github: "http://github.com/dev" },
        }),
      })
    );

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain("SegredoPII");
    expect(mocks.upsertProfile).not.toHaveBeenCalled();
  });

  it("retorna 200 em GET e PUT válidos com Cache-Control private, no-store", async () => {
    const dto = {
      ...EMPTY_PROFILE,
      headline: "Backend Engineer",
      updatedAt: "2026-12-21T12:00:00.000Z",
    };
    mocks.getProfileByUserId.mockResolvedValue(dto);
    mocks.upsertProfile.mockResolvedValue(dto);

    const getRes = await GET(
      new Request("http://localhost:3000/api/v1/me/profile", { method: "GET" })
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await getRes.json()).toEqual({ profile: dto });

    const putRes = await PUT(
      new Request("http://localhost:3000/api/v1/me/profile", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...EMPTY_PROFILE, headline: "Backend Engineer" }),
      })
    );
    expect(putRes.status).toBe(200);
    expect(putRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await putRes.json()).toEqual({ profile: dto });
  });
});
