import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const TEST_SECRET = "test-external-secret-32-chars-minimum";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  getAppPool: vi.fn(() => ({})),
  ensureVerifiedAppPool: vi.fn(async () => {}),
}));

vi.mock("@/db/client", () => ({
  getAppPool: mocks.getAppPool,
}));

vi.mock("../../src/db/client.ts", () => ({
  getAppPool: mocks.getAppPool,
}));

vi.mock("../../src/db/role-check.ts", () => ({
  ensureVerifiedAppPool: mocks.ensureVerifiedAppPool,
}));

vi.mock("../../src/services/security/rate-limit.ts", () => ({
  enforceAuthenticatedUserRateLimit: vi.fn(async () => ({})),
}));

vi.mock("drizzle-orm/node-postgres", () => ({
  drizzle: () => ({
    select: mocks.select,
  }),
}));

import {
  EXTERNAL_TOKEN_PREFIX,
  authenticateExternalRequest,
  createExternalApiToken,
  timingSafeEqualStrings,
  verifySignedExternalToken,
} from "@/services/external-api/auth";

function mockDbUserRows(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const from = vi.fn().mockReturnValue({ where });
  mocks.select.mockReturnValueOnce({ from });
}

describe("external-api auth", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetAllMocks();
    process.env = { ...originalEnv };
    process.env.EXTERNAL_API_SECRET = TEST_SECRET;
    mocks.getAppPool.mockReturnValue({});
    mocks.ensureVerifiedAppPool.mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it("timingSafeEqualStrings compares equal and unequal strings safely", () => {
    expect(timingSafeEqualStrings("abc123", "abc123")).toBe(true);
    expect(timingSafeEqualStrings("abc123", "abc124")).toBe(false);
    expect(timingSafeEqualStrings("abc", "abcd")).toBe(false);
  });

  it("creates and verifies signed radardev_v1 token", () => {
    const token = createExternalApiToken(USER_UUID, {
      nowSeconds: 1_700_000_000,
      expiresInSeconds: 3600,
    });
    expect(token.startsWith(`${EXTERNAL_TOKEN_PREFIX}.`)).toBe(true);
    expect(
      verifySignedExternalToken(token, TEST_SECRET, 1_700_000_100)
    ).toBe(USER_UUID);
  });

  it("rejects tampered, malformed, wrong-secret, or expired tokens", () => {
    const token = createExternalApiToken(USER_UUID, {
      nowSeconds: 1_700_000_000,
      expiresInSeconds: 60,
    });
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -1)}X`;

    expect(
      verifySignedExternalToken(tampered, TEST_SECRET, 1_700_000_010)
    ).toBeNull();
    expect(
      verifySignedExternalToken("radardev_v1.onlytwo", TEST_SECRET)
    ).toBeNull();
    expect(
      verifySignedExternalToken(token, TEST_SECRET, 1_700_000_060)
    ).toBeNull();
    expect(
      verifySignedExternalToken(
        token,
        "wrong-secret-with-at-least-32-characters",
        1_700_000_010
      )
    ).toBeNull();
  });

  it("fails closed when EXTERNAL_API_SECRET is missing or too short", async () => {
    const token = createExternalApiToken(USER_UUID, { secret: TEST_SECRET });
    delete process.env.EXTERNAL_API_SECRET;

    const missingSecret = await authenticateExternalRequest(
      new Request("https://app.test/api/mcp", {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    expect(missingSecret).toBeNull();

    process.env.EXTERNAL_API_SECRET = "too-short";
    const shortSecret = await authenticateExternalRequest(
      new Request("https://app.test/api/mcp", {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    expect(shortSecret).toBeNull();
  });

  it("returns null when Authorization header is missing or not Bearer", async () => {
    expect(
      await authenticateExternalRequest(new Request("https://app.test/api/mcp"))
    ).toBeNull();
    expect(
      await authenticateExternalRequest(
        new Request("https://app.test/api/mcp", {
          headers: { authorization: "Basic abc" },
        })
      )
    ).toBeNull();
  });

  it("authenticates signed token only if user exists and is active in DB", async () => {
    const token = createExternalApiToken(USER_UUID);
    mockDbUserRows([{ id: USER_UUID }]);
    mockDbUserRows([]); // sem marcador de revogação

    const ok = await authenticateExternalRequest(
      new Request("https://app.test/api/mcp", {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    expect(ok).toEqual({ userId: USER_UUID });

    mockDbUserRows([]);
    const inactiveOrMissing = await authenticateExternalRequest(
      new Request("https://app.test/api/mcp", {
        headers: { authorization: `Bearer ${token}` },
      })
    );
    expect(inactiveOrMissing).toBeNull();
  });

  it("rejects tokens with iat <= revoked_at second and accepts newer tokens", async () => {
    const baseSeconds = Math.floor(Date.now() / 1000) - 60;
    const revokedAt = new Date(baseSeconds * 1000 + 500);
    const revokedAtSeconds = Math.floor(revokedAt.getTime() / 1000);

    const olderToken = createExternalApiToken(USER_UUID, {
      nowSeconds: revokedAtSeconds - 10,
      expiresInSeconds: 3600,
    });
    mockDbUserRows([{ id: USER_UUID }]);
    mockDbUserRows([{ revokedAt }]);
    expect(
      await authenticateExternalRequest(
        new Request("https://app.test/api/mcp", {
          headers: { authorization: `Bearer ${olderToken}` },
        })
      )
    ).toBeNull();

    const sameSecondToken = createExternalApiToken(USER_UUID, {
      nowSeconds: revokedAtSeconds,
      expiresInSeconds: 3600,
    });
    mockDbUserRows([{ id: USER_UUID }]);
    mockDbUserRows([{ revokedAt }]);
    expect(
      await authenticateExternalRequest(
        new Request("https://app.test/api/mcp", {
          headers: { authorization: `Bearer ${sameSecondToken}` },
        })
      )
    ).toBeNull();

    const newerToken = createExternalApiToken(USER_UUID, {
      nowSeconds: revokedAtSeconds + 1,
      expiresInSeconds: 3600,
    });
    mockDbUserRows([{ id: USER_UUID }]);
    mockDbUserRows([{ revokedAt }]);
    expect(
      await authenticateExternalRequest(
        new Request("https://app.test/api/mcp", {
          headers: { authorization: `Bearer ${newerToken}` },
        })
      )
    ).toEqual({ userId: USER_UUID });
  });

  it("fails closed when database query throws", async () => {
    const token = createExternalApiToken(USER_UUID);
    const limit = vi.fn().mockRejectedValue(new Error("db connection lost"));
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    mocks.select.mockReturnValueOnce({ from });

    await expect(
      authenticateExternalRequest(
        new Request("https://app.test/api/mcp", {
          headers: { authorization: `Bearer ${token}` },
        })
      )
    ).rejects.toThrow("db connection lost");
  });
});
