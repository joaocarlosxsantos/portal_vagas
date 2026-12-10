import { beforeEach, describe, expect, it, vi } from "vitest";
import { UnauthorizedError, ValidationError } from "@/lib/errors";

const runCronSyncCycleMock = vi.fn();

vi.mock("@/services/sync/dispatcher", () => ({
  runCronSyncCycle: (...args: unknown[]) => runCronSyncCycleMock(...args),
}));

import { handleCronSyncRequest } from "@/services/sync/cron";

const BASE_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "test",
  APP_ORIGIN: "http://localhost:3000",
  SIGNUP_MODE: "open",
  SYNC_ENABLED: "false",
  DB_DRIVER: "postgres",
  CRON_SECRET: "unit-cron-secret-value-at-least-32-characters",
  CSRF_SECRET: "unit-csrf-secret-value-at-least-32-characters",
  RATE_LIMIT_HMAC_SECRET: "unit-hmac-secret-value-at-least-32-characters",
  INGEST_HMAC_SECRET: "unit-ingest-secret-value-at-least-32-chars",
};

describe("src/services/sync/cron.ts", () => {
  beforeEach(() => {
    runCronSyncCycleMock.mockReset();
  });

  it("rejeita Authorization ausente, não-Bearer, vazio ou com segredo divergente", async () => {
    const requests = [
      new Request("http://localhost:3000/api/internal/cron/sync"),
      new Request("http://localhost:3000/api/internal/cron/sync", {
        headers: { Authorization: "Basic dXNlcjpwYXNz" },
      }),
      new Request("http://localhost:3000/api/internal/cron/sync", {
        headers: { Authorization: "Bearer    " },
      }),
      new Request("http://localhost:3000/api/internal/cron/sync", {
        headers: { Authorization: "Bearer wrong-secret-token" },
      }),
    ];

    for (const req of requests) {
      await expect(
        handleCronSyncRequest(req, { env: BASE_ENV })
      ).rejects.toThrow(UnauthorizedError);
    }
    expect(runCronSyncCycleMock).not.toHaveBeenCalled();
  });

  it("rejeita query params inesperados mesmo quando autenticado", async () => {
    const req = new Request(
      "http://localhost:3000/api/internal/cron/sync?source=gupy",
      {
        headers: { Authorization: `Bearer ${BASE_ENV.CRON_SECRET}` },
      }
    );

    await expect(
      handleCronSyncRequest(req, { env: BASE_ENV })
    ).rejects.toThrow(ValidationError);
    expect(runCronSyncCycleMock).not.toHaveBeenCalled();
  });

  it("retorna 200 { enabled: false, processed: 0 } com no-store quando SYNC_ENABLED=false", async () => {
    const req = new Request("http://localhost:3000/api/internal/cron/sync", {
      headers: { Authorization: `Bearer ${BASE_ENV.CRON_SECRET}` },
    });

    const res = await handleCronSyncRequest(req, { env: BASE_ENV });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ enabled: false, processed: 0 });
    expect(runCronSyncCycleMock).not.toHaveBeenCalled();
  });

  it("executa runCronSyncCycle e retorna resumo completo quando SYNC_ENABLED=true", async () => {
    runCronSyncCycleMock.mockResolvedValueOnce({
      recoveredLeases: 1,
      enqueuedRuns: 2,
      batchesExecuted: 3,
      deferredRuns: 0,
      failedRuns: 0,
      leaseConflicts: 0,
      cleanup: { deletedReceipts: 4, deletedRuns: 1, deletedBuckets: 2 },
    });

    const req = new Request("http://localhost:3000/api/internal/cron/sync", {
      headers: { Authorization: `Bearer ${BASE_ENV.CRON_SECRET}` },
    });

    const res = await handleCronSyncRequest(req, {
      env: { ...BASE_ENV, SYNC_ENABLED: "true" },
      budgetMs: 10_000,
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(runCronSyncCycleMock).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      enabled: true,
      processed: 3,
      recoveredLeases: 1,
      enqueuedRuns: 2,
      batchesExecuted: 3,
      deferredRuns: 0,
      failedRuns: 0,
      leaseConflicts: 0,
      cleanup: { deletedReceipts: 4, deletedRuns: 1, deletedBuckets: 2 },
    });
  });
});
