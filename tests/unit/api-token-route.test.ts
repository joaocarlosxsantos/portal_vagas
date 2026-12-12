import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const TEST_SECRET = "test-external-secret-32-chars-minimum";

const mocks = vi.hoisted(() => ({
  getExternalApiTokenClockState: vi.fn(),
  revokeExternalApiTokensForUser: vi.fn(),
  requireSession: vi.fn(),
  assertAllowedMutationOrigin: vi.fn(),
  assertRequestCsrf: vi.fn(),
  enforceAuthenticatedUserRateLimit: vi.fn(),
  getAppPool: vi.fn(() => ({})),
}));

vi.mock("@/db/client", () => ({
  getAppPool: mocks.getAppPool,
}));

vi.mock("@/db/repositories/sessions", () => ({
  getExternalApiTokenClockState: mocks.getExternalApiTokenClockState,
  revokeExternalApiTokensForUser: mocks.revokeExternalApiTokensForUser,
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: mocks.requireSession,
}));

vi.mock("@/services/auth/origin", () => ({
  assertAllowedMutationOrigin: mocks.assertAllowedMutationOrigin,
}));

vi.mock("@/services/auth/csrf", () => ({
  assertRequestCsrf: mocks.assertRequestCsrf,
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserRateLimit: mocks.enforceAuthenticatedUserRateLimit,
}));

import { POST } from "../../app/api/v1/me/api-token/route";
import { verifySignedExternalTokenPayload } from "@/services/external-api/auth";

describe("POST /api/v1/me/api-token clock alignment", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetAllMocks();
    process.env = { ...originalEnv };
    process.env.EXTERNAL_API_SECRET = TEST_SECRET;
    mocks.requireSession.mockResolvedValue({
      userId: USER_UUID,
      tokenHash: "a".repeat(64),
    });
    mocks.enforceAuthenticatedUserRateLimit.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = originalEnv;
  });

  it("usa dbNow do banco para iat mesmo quando o relógio da aplicação está adiantado", async () => {
    const appAheadMs = 1_700_000_120_000;
    const dbNow = new Date(1_700_000_000_400);
    vi.spyOn(Date, "now").mockReturnValue(appAheadMs);
    mocks.getExternalApiTokenClockState.mockResolvedValue({
      dbNow,
      revokedAt: null,
    });

    const response = await POST(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string };
    const payload = verifySignedExternalTokenPayload(
      body.token,
      TEST_SECRET,
      1_700_000_000
    );
    expect(payload?.iat).toBe(1_700_000_000);
  });

  it("emite iat = revokedSeconds + 1 quando dbNow está no mesmo segundo da revogação", async () => {
    const dbNow = new Date(1_700_000_000_800);
    const revokedAt = new Date(1_700_000_000_200);
    mocks.getExternalApiTokenClockState.mockResolvedValue({
      dbNow,
      revokedAt,
    });

    const response = await POST(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string };
    const payload = verifySignedExternalTokenPayload(
      body.token,
      TEST_SECRET,
      1_700_000_000
    );
    expect(payload?.iat).toBe(1_700_000_001);
  });
});
