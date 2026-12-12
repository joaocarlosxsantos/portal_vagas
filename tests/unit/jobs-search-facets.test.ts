import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobSearchResponseDto } from "@/services/jobs/dto";

const TEST_USER_ID = randomUUID();
const TEST_SOURCE_ID = randomUUID();
const AS_OF_EXACT = new Date().toISOString();

const TEST_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  CSRF_SECRET: "a".repeat(64),
  CRON_SECRET: "b".repeat(64),
  RATE_LIMIT_HMAC_SECRET: "c".repeat(64),
  INGEST_HMAC_SECRET: "d".repeat(64),
  SYNC_ENABLED: "false",
} as unknown as NodeJS.ProcessEnv;

const searchCatalogJobsMock = vi.fn();
const listEligibleStackFacetsMock = vi.fn();

vi.mock("@/services/auth/session", () => ({
  inspectSessionCookie: vi.fn(() => ({ status: "present", token: "session-token" })),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: vi.fn(async () => ({ userId: TEST_USER_ID, tokenHash: "hash" })),
  withAuthenticatedTransaction: vi.fn(
    async (
      _request: Request,
      callback: (tx: unknown, context: { userId: string }) => Promise<unknown>
    ) => callback({}, { userId: TEST_USER_ID })
  ),
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserRateLimit: vi.fn(async () => ({})),
  enforceAuthenticatedUserReadRateLimit: vi.fn(async () => ({})),
}));

vi.mock("@/db/repositories/sources", () => ({
  listSourceFreshnessWithDbNow: vi.fn(async () => ({
    asOfExact: AS_OF_EXACT,
    staleEligibleSourceIds: [],
    rows: [
      {
        sourceId: TEST_SOURCE_ID,
        key: "gupy",
        enabled: true,
        withinStaleWindow: true,
      },
    ],
    sourceFreshness: [],
  })),
}));

vi.mock("@/db/repositories/jobs", () => ({
  searchCatalogJobs: searchCatalogJobsMock,
  listEligibleStackFacets: listEligibleStackFacetsMock,
}));

describe("handleSearchJobsRequest stack facets pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("consulta listEligibleStackFacets na página 1 e omite na paginação com cursor preservando filtro de stack", async () => {
    const { handleSearchJobsRequest } = await import("@/services/jobs/search");
    const firstJobId = randomUUID();
    const secondJobId = randomUUID();
    const publishedAt = new Date(Date.now() - 60_000).toISOString();

    searchCatalogJobsMock
      .mockResolvedValueOnce({
        items: [{ id: firstJobId, title: "React Dev 1", stackTags: ["react"] }],
        hasMore: true,
        lastCursorTuple: {
          kind: "newest",
          publishedAt,
          id: firstJobId,
        },
      })
      .mockResolvedValueOnce({
        items: [{ id: secondJobId, title: "React Dev 2", stackTags: ["react"] }],
        hasMore: false,
        lastCursorTuple: null,
      });

    listEligibleStackFacetsMock.mockResolvedValueOnce([
      { value: "react", count: "2" },
      { value: "typescript", count: "1" },
    ]);

    const page1Res = await handleSearchJobsRequest(
      new Request("http://localhost:3000/api/v1/jobs?stack=react&limit=1"),
      { env: TEST_ENV }
    );
    expect(page1Res.status).toBe(200);
    const page1Body = (await page1Res.json()) as JobSearchResponseDto;

    expect(listEligibleStackFacetsMock).toHaveBeenCalledTimes(1);
    expect(page1Body.stackFacets).toEqual([
      { value: "react", label: "React", count: 2 },
      { value: "typescript", label: "TypeScript", count: 1 },
    ]);
    expect(page1Body.nextCursor).toBeTruthy();
    expect(searchCatalogJobsMock).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        cursorLast: null,
        filters: expect.objectContaining({ stack: ["react"] }),
      })
    );

    const page2Res = await handleSearchJobsRequest(
      new Request(
        `http://localhost:3000/api/v1/jobs?stack=react&limit=1&cursor=${encodeURIComponent(page1Body.nextCursor!)}`
      ),
      { env: TEST_ENV }
    );
    expect(page2Res.status).toBe(200);
    const page2Body = (await page2Res.json()) as JobSearchResponseDto;

    expect(listEligibleStackFacetsMock).toHaveBeenCalledTimes(1);
    expect(page2Body.stackFacets).toBeUndefined();
    expect(page2Body.items).toHaveLength(1);
    expect(page2Body.items[0]?.id).toBe(secondJobId);
    expect(searchCatalogJobsMock).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        cursorLast: {
          kind: "newest",
          publishedAt,
          id: firstJobId,
        },
        filters: expect.objectContaining({ stack: ["react"] }),
      })
    );
  });
});
