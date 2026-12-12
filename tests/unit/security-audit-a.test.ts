import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitError } from "@/lib/errors";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const JOB_ID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  enforceAuthenticatedUserRateLimit: vi.fn(),
  enforceAuthenticatedUserReadRateLimit: vi.fn(),
  searchCatalogJobs: vi.fn(),
  findCatalogJobDetailById: vi.fn(),
  listUserJobActions: vi.fn(),
  authenticateExternalRequest: vi.fn(),
  handleMcpJsonRpcRequest: vi.fn(),
}));

vi.mock("@/services/auth/session", () => ({
  inspectSessionCookie: vi.fn(() => ({
    status: "present",
    rawToken: "a".repeat(43),
    tokenHash: "b".repeat(64),
  })),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: mocks.requireSession,
  withAuthenticatedTransaction: mocks.withAuthenticatedTransaction,
  withExternalUserTransaction: vi.fn(),
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserRateLimit: mocks.enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit:
    mocks.enforceAuthenticatedUserReadRateLimit,
}));

vi.mock("@/db/repositories/jobs", () => ({
  searchCatalogJobs: mocks.searchCatalogJobs,
  listEligibleStackFacets: vi.fn(async () => []),
  findCatalogJobDetailById: mocks.findCatalogJobDetailById,
}));

vi.mock("@/db/repositories/job-actions", () => ({
  listUserJobActions: mocks.listUserJobActions,
  setUserJobSavedState: vi.fn(),
  recordUserJobApplyClick: vi.fn(),
  updateUserJobStatus: vi.fn(),
}));

vi.mock("@/services/external-api/auth", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/external-api/auth")>();
  return {
    ...actual,
    authenticateExternalRequest: mocks.authenticateExternalRequest,
  };
});

vi.mock("@/services/mcp/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/mcp/server")>();
  return {
    ...actual,
    handleMcpJsonRpcRequest: mocks.handleMcpJsonRpcRequest,
  };
});

const TEST_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  CSRF_SECRET: "a".repeat(64),
  CRON_SECRET: "b".repeat(64),
  RATE_LIMIT_HMAC_SECRET: "c".repeat(64),
  INGEST_HMAC_SECRET: "d".repeat(64),
  SYNC_ENABLED: "false",
} as unknown as NodeJS.ProcessEnv;

describe("Auditoria de segurança A — regressões", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSession.mockResolvedValue({
      userId: USER_ID,
      tokenHash: "b".repeat(64),
    });
    mocks.withAuthenticatedTransaction.mockImplementation(
      async (
        _req: Request,
        cb: (tx: unknown, ctx: { userId: string }) => Promise<unknown>
      ) => cb({}, { userId: USER_ID })
    );
  });

  it("aplica rate limit de leitura por usuário em GET /api/v1/jobs antes da consulta", async () => {
    const { handleSearchJobsRequest } = await import("@/services/jobs/search");
    mocks.enforceAuthenticatedUserReadRateLimit.mockRejectedValueOnce(
      new RateLimitError(60)
    );

    await expect(
      handleSearchJobsRequest(
        new Request("http://localhost:3000/api/v1/jobs?q=react"),
        { env: TEST_ENV }
      )
    ).rejects.toMatchObject({ statusCode: 429 });

    expect(mocks.enforceAuthenticatedUserReadRateLimit).toHaveBeenCalledWith(
      { userId: USER_ID },
      { env: TEST_ENV }
    );
    expect(mocks.enforceAuthenticatedUserRateLimit).not.toHaveBeenCalled();
    expect(mocks.searchCatalogJobs).not.toHaveBeenCalled();
  });

  it("aplica rate limit de leitura por usuário em GET /api/v1/jobs/[id] antes da consulta", async () => {
    const { handleGetJobDetailRequest } = await import("@/services/jobs/detail");
    mocks.enforceAuthenticatedUserReadRateLimit.mockRejectedValueOnce(
      new RateLimitError(60)
    );

    await expect(
      handleGetJobDetailRequest(
        new Request(`http://localhost:3000/api/v1/jobs/${JOB_ID}`),
        JOB_ID,
        { env: TEST_ENV }
      )
    ).rejects.toMatchObject({ statusCode: 429 });

    expect(mocks.enforceAuthenticatedUserReadRateLimit).toHaveBeenCalledWith(
      { userId: USER_ID },
      { env: TEST_ENV }
    );
    expect(mocks.enforceAuthenticatedUserRateLimit).not.toHaveBeenCalled();
    expect(mocks.findCatalogJobDetailById).not.toHaveBeenCalled();
  });

  it("aplica rate limit de leitura por usuário em GET /api/v1/me/job-actions antes da consulta", async () => {
    const { handleListUserJobActionsRequest } = await import(
      "@/services/jobs/actions"
    );
    mocks.enforceAuthenticatedUserReadRateLimit.mockRejectedValueOnce(
      new RateLimitError(60)
    );

    await expect(
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions"),
        { env: TEST_ENV }
      )
    ).rejects.toMatchObject({ statusCode: 429 });

    expect(mocks.enforceAuthenticatedUserReadRateLimit).toHaveBeenCalledWith(
      { userId: USER_ID },
      { env: TEST_ENV }
    );
    expect(mocks.enforceAuthenticatedUserRateLimit).not.toHaveBeenCalled();
    expect(mocks.listUserJobActions).not.toHaveBeenCalled();
  });

  it("POST /api/mcp rejeita payload acima de 16 KiB (413) e Content-Type inválido (415)", async () => {
    const { POST } = await import("../../app/api/mcp/route");
    mocks.authenticateExternalRequest.mockResolvedValue({ userId: USER_ID });

    const oversized = JSON.stringify({
      jsonrpc: "2.0",
      id: randomUUID(),
      method: "tools/list",
      params: { pad: "x".repeat(17 * 1024) },
    });

    const res413 = await POST(
      new Request("https://app.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: oversized,
      })
    );
    expect(res413.status).toBe(413);
    expect(mocks.handleMcpJsonRpcRequest).not.toHaveBeenCalled();

    const res415 = await POST(
      new Request("https://app.test/api/mcp", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
      })
    );
    expect(res415.status).toBe(415);
    expect(mocks.handleMcpJsonRpcRequest).not.toHaveBeenCalled();
  });
});
