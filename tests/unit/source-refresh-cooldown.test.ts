import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import type {
  RateLimitBucketSpec,
  RateLimitConsumptionResult,
} from "@/db/repositories/rate-limits";
import { RateLimitError, ServiceUnavailableError } from "@/lib/errors";

const bucketCounts = new Map<string, number>();

const {
  consumeBucketsAtomicMock,
  requireSessionMock,
  getSourceMetadataForRefreshMock,
  enqueueManualSourceRefreshMock,
  evaluateSourceEligibilityMock,
} = vi.hoisted(() => ({
  consumeBucketsAtomicMock: vi.fn(),
  requireSessionMock: vi.fn(),
  getSourceMetadataForRefreshMock: vi.fn(),
  enqueueManualSourceRefreshMock: vi.fn(),
  evaluateSourceEligibilityMock: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return {
    ...actual,
    after: vi.fn(),
  };
});

vi.mock("@/db/client", () => ({
  getAppPool: vi.fn(() => ({}) as Pool),
  getSyncPool: vi.fn(() => ({}) as Pool),
}));

vi.mock("@/db/repositories/rate-limits", () => ({
  consumeBucketsAtomic: consumeBucketsAtomicMock,
}));

vi.mock("@/services/auth/origin", () => ({
  assertAllowedMutationOrigin: vi.fn(),
}));

vi.mock("@/services/auth/csrf", () => ({
  assertRequestCsrf: vi.fn(),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: requireSessionMock,
}));

vi.mock("@/db/repositories/sync-runs", () => ({
  getSourceMetadataForRefresh: getSourceMetadataForRefreshMock,
}));

vi.mock("@/services/sync/enqueue", () => ({
  evaluateSourceEligibility: evaluateSourceEligibilityMock,
  enqueueManualSourceRefresh: enqueueManualSourceRefreshMock,
}));

import {
  enforceSourceRefreshRateLimit,
  hashRateLimitKey,
  SOURCE_REFRESH_COOLDOWN_SECONDS,
} from "@/services/security/rate-limit";
import { POST } from "../../app/api/v1/sources/[id]/refresh/route";

const SOURCE_ID = "11111111-1111-4111-8111-111111111111";
const USER_1_ID = "00000000-0000-4000-8000-000000000001";
const USER_2_ID = "00000000-0000-4000-8000-000000000002";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  APP_ENV: "test",
  APP_ORIGIN: "http://localhost:3000",
  SIGNUP_MODE: "open",
  SYNC_ENABLED: "true",
  DB_DRIVER: "postgres",
  CRON_SECRET: "unit-cron-secret-value-at-least-32-characters",
  CSRF_SECRET: "unit-csrf-secret-value-at-least-32-characters",
  RATE_LIMIT_HMAC_SECRET: "unit-hmac-secret-value-at-least-32-characters",
  INGEST_HMAC_SECRET: "unit-ingest-secret-value-at-least-32-chars",
};

function simulateAtomicBuckets(
  specs: readonly RateLimitBucketSpec[]
): RateLimitConsumptionResult {
  let allowed = true;
  let maxRetryAfterSeconds = 1;
  const counts = specs.map((spec) => {
    const mapKey = `${spec.bucketType}:${spec.keyHash}`;
    const nextCount = (bucketCounts.get(mapKey) ?? 0) + 1;
    bucketCounts.set(mapKey, nextCount);
    const retryAfterSeconds = spec.windowSeconds;
    if (nextCount > spec.limit) {
      allowed = false;
      maxRetryAfterSeconds = Math.max(maxRetryAfterSeconds, retryAfterSeconds);
    }
    return {
      bucketType: spec.bucketType,
      count: nextCount,
      limit: spec.limit,
      retryAfterSeconds,
    };
  });

  return { allowed, maxRetryAfterSeconds, counts };
}

describe("source refresh cooldown por fonte", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    bucketCounts.clear();
    vi.clearAllMocks();
    Object.assign(process.env, TEST_ENV);

    consumeBucketsAtomicMock.mockImplementation(
      async (_pool: Pool, specs: readonly RateLimitBucketSpec[]) =>
        simulateAtomicBuckets(specs)
    );
    getSourceMetadataForRefreshMock.mockResolvedValue({
      id: SOURCE_ID,
      enabled: true,
    });
    evaluateSourceEligibilityMock.mockReturnValue({
      eligible: true,
      reason: "eligible",
      nextEligibleAt: null,
    });
    enqueueManualSourceRefreshMock.mockResolvedValue({
      sourceId: SOURCE_ID,
      queued: true,
      runId: "22222222-2222-4222-8222-222222222222",
      reason: "queued",
      nextEligibleAt: null,
      shouldScheduleAfter: false,
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("usa cooldown padrão de 60s e aplica bucket por usuário e por fonte (sourceId)", async () => {
    expect(SOURCE_REFRESH_COOLDOWN_SECONDS).toBe(60);

    const fakePool = {} as Pool;
    await enforceSourceRefreshRateLimit(
      { userId: USER_1_ID, sourceId: SOURCE_ID },
      { pool: fakePool, env: TEST_ENV }
    );

    expect(consumeBucketsAtomicMock).toHaveBeenCalledTimes(1);
    const [, specs] = consumeBucketsAtomicMock.mock.calls[0] as [
      Pool,
      RateLimitBucketSpec[],
    ];

    expect(specs).toEqual([
      {
        bucketType: "source_refresh_user",
        keyHash: hashRateLimitKey(
          "source_refresh_user",
          USER_1_ID,
          TEST_ENV.RATE_LIMIT_HMAC_SECRET!
        ),
        windowSeconds: 60,
        limit: 1,
      },
      {
        bucketType: "source_refresh_source",
        keyHash: hashRateLimitKey(
          "source_refresh_source",
          SOURCE_ID,
          TEST_ENV.RATE_LIMIT_HMAC_SECRET!
        ),
        windowSeconds: SOURCE_REFRESH_COOLDOWN_SECONDS,
        limit: 1,
      },
    ]);
  });

  it("retorna 429 com Retry-After quando uma segunda conta dispara a mesma fonte dentro do cooldown", async () => {
    requireSessionMock
      .mockResolvedValueOnce({ userId: USER_1_ID, tokenHash: "hash-1" })
      .mockResolvedValueOnce({ userId: USER_2_ID, tokenHash: "hash-2" });

    const makeRequest = () =>
      new Request(`http://localhost:3000/api/v1/sources/${SOURCE_ID}/refresh`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });

    const firstRes = await POST(makeRequest(), {
      params: Promise.resolve({ id: SOURCE_ID }),
    });
    expect(firstRes.status).toBe(202);

    const secondRes = await POST(makeRequest(), {
      params: Promise.resolve({ id: SOURCE_ID }),
    });
    expect(secondRes.status).toBe(429);
    expect(secondRes.headers.get("Retry-After")).toBe(
      String(SOURCE_REFRESH_COOLDOWN_SECONDS)
    );

    const body = (await secondRes.json()) as {
      error: { code: string; message: string };
      requestId: string;
    };
    expect(body.error.code).toBe("rate_limited");
    expect(body.error.message).toBeTruthy();
    expect(typeof body.requestId).toBe("string");
    expect(enqueueManualSourceRefreshMock).toHaveBeenCalledTimes(1);
  });

  it("lança RateLimitError na segunda chamada para a mesma fonte por usuário distinto", async () => {
    const fakePool = {} as Pool;
    await enforceSourceRefreshRateLimit(
      { userId: USER_1_ID, sourceId: SOURCE_ID },
      { pool: fakePool, env: TEST_ENV }
    );

    await expect(
      enforceSourceRefreshRateLimit(
        { userId: USER_2_ID, sourceId: SOURCE_ID },
        { pool: fakePool, env: TEST_ENV }
      )
    ).rejects.toBeInstanceOf(RateLimitError);
  });

  it("falha fechado (503 ServiceUnavailableError) quando o banco está indisponível", async () => {
    const connErr = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });
    consumeBucketsAtomicMock.mockRejectedValueOnce(connErr);

    await expect(
      enforceSourceRefreshRateLimit(
        { userId: USER_1_ID, sourceId: SOURCE_ID },
        { pool: {} as Pool, env: TEST_ENV }
      )
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});
