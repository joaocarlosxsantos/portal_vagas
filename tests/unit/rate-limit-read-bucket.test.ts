import type { Pool } from "pg";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  consumeBucketsAtomic: vi.fn(),
}));

vi.mock("@/db/repositories/rate-limits", () => ({
  consumeBucketsAtomic: mocks.consumeBucketsAtomic,
}));

const TEST_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  CSRF_SECRET: "a".repeat(64),
  CRON_SECRET: "b".repeat(64),
  RATE_LIMIT_HMAC_SECRET: "c".repeat(64),
  INGEST_HMAC_SECRET: "d".repeat(64),
  SYNC_ENABLED: "false",
} as unknown as NodeJS.ProcessEnv;

describe("rate-limit — balde separado de leitura autenticada", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.consumeBucketsAtomic.mockResolvedValue({
      allowed: true,
      maxRetryAfterSeconds: 0,
      results: [],
    });
  });

  it("usa balde auth_user_read (240/60s) independente do balde auth_user (60/60s)", async () => {
    const {
      AUTHENTICATED_USER_READ_LIMIT,
      enforceAuthenticatedUserRateLimit,
      enforceAuthenticatedUserReadRateLimit,
    } = await import("@/services/security/rate-limit");

    const dummyPool = {} as Pool;
    const userId = "11111111-1111-4111-8111-111111111111";

    await enforceAuthenticatedUserReadRateLimit(
      { userId },
      { pool: dummyPool, env: TEST_ENV }
    );
    await enforceAuthenticatedUserRateLimit(
      { userId },
      { pool: dummyPool, env: TEST_ENV }
    );

    expect(mocks.consumeBucketsAtomic).toHaveBeenCalledTimes(2);
    const readSpec = mocks.consumeBucketsAtomic.mock.calls[0][1][0];
    const sharedSpec = mocks.consumeBucketsAtomic.mock.calls[1][1][0];

    expect(readSpec.bucketType).toBe("auth_user_read");
    expect(readSpec.windowSeconds).toBe(60);
    expect(readSpec.limit).toBe(AUTHENTICATED_USER_READ_LIMIT);
    expect(readSpec.limit).toBe(240);

    expect(sharedSpec.bucketType).toBe("auth_user");
    expect(sharedSpec.windowSeconds).toBe(60);
    expect(sharedSpec.limit).toBe(60);
    expect(readSpec.keyHash).not.toBe(sharedSpec.keyHash);
  });
});
