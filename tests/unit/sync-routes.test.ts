import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ValidationError } from "@/lib/errors";
import { handleCronSyncRequest } from "@/services/sync/cron";
import {
  assertAuthorizedCronRequest,
  parseCronSyncQuery,
} from "@/services/sync/schemas";

const TEST_ENV: NodeJS.ProcessEnv = {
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

describe("PR-07 vercel.json e contrato do endpoint cron", () => {
  it("configura cron diário às 08:00 UTC em vercel.json apontando para /api/internal/cron/sync", () => {
    const raw = readFileSync(
      path.resolve(process.cwd(), "vercel.json"),
      "utf8"
    );
    const parsed = JSON.parse(raw) as {
      crons?: Array<{ path: string; schedule: string }>;
    };
    expect(parsed.crons).toEqual([
      {
        path: "/api/internal/cron/sync",
        schedule: "0 8 * * *",
      },
    ]);
  });

  it("rejeita Authorization ausente/inválido antes de SQL e rejeita query params inesperados", async () => {
    const noHeaderReq = new Request("http://localhost:3000/api/internal/cron/sync");
    expect(() => assertAuthorizedCronRequest(noHeaderReq, TEST_ENV)).toThrow(
      /Credencial/i
    );

    const wrongSecretReq = new Request(
      "http://localhost:3000/api/internal/cron/sync",
      {
        headers: {
          Authorization: "Bearer wrong-secret-token",
        },
      }
    );
    expect(() =>
      assertAuthorizedCronRequest(wrongSecretReq, TEST_ENV)
    ).toThrow(/Credencial/i);

    expect(() =>
      parseCronSyncQuery(new URLSearchParams("source=gupy&pages=5"))
    ).toThrow(ValidationError);

    // Quando SYNC_ENABLED=false, autenticado retorna 200 sem tocar no banco
    const fakeSyncPool = {
      query: vi.fn(),
      connect: vi.fn(),
    };
    const validReq = new Request("http://localhost:3000/api/internal/cron/sync", {
      headers: {
        Authorization: `Bearer ${TEST_ENV.CRON_SECRET}`,
      },
    });
    const res = await handleCronSyncRequest(validReq, {
      env: TEST_ENV,
      syncPool: fakeSyncPool as unknown as import("pg").Pool,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: false, processed: 0 });
    expect(fakeSyncPool.query).not.toHaveBeenCalled();
    expect(fakeSyncPool.connect).not.toHaveBeenCalled();
  });
});
