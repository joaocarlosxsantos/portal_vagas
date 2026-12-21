import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { POST as hitPost } from "../../app/api/pulse/hit/route";
import { GET as snapshotGet } from "../../app/api/pulse/snapshot/route";
import type { AppDatabase } from "../../src/db/client";
import { forwardPulseHit, normalizePulseHitPath } from "../../src/services/pulse/hit";
import {
  buildPulseSnapshot,
  isAuthorizedPulseSnapshotRequest,
} from "../../src/services/pulse/snapshot";

const boundedShortString = z.string().min(1).max(128);
const boundedLabelString = z.string().min(1).max(200);
const boundedHintString = z.string().max(300);
const boundedDayString = z.string().min(1).max(32);

const strictPulseSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    generatedAt: z.string().min(1).max(64),
    health: z
      .object({
        dbOk: z.boolean(),
        latencyMs: z.number().finite().min(0),
      })
      .strict(),
    kpis: z
      .array(
        z
          .object({
            key: boundedShortString,
            label: boundedLabelString,
            value: z.number().finite(),
            format: z.enum(["number", "percent", "ms", "bytes"]).optional(),
            hint: boundedHintString.optional(),
          })
          .strict()
      )
      .max(24)
      .optional(),
    users: z
      .object({
        total: z.number().int().min(0),
        today: z.number().int().min(0),
        last7d: z.number().int().min(0),
        last30d: z.number().int().min(0),
        onboardedPct: z.number().finite().min(0).max(100).optional(),
        active7d: z.number().int().min(0).optional(),
        active30d: z.number().int().min(0).optional(),
        dailyNew30d: z
          .array(
            z
              .object({
                day: boundedDayString,
                count: z.number().int().min(0),
              })
              .strict()
          )
          .max(60),
        growthTimeline: z
          .array(
            z
              .object({
                day: boundedDayString,
                newUsers: z.number().int().min(0),
                totalUsers: z.number().int().min(0),
              })
              .strict()
          )
          .max(400),
        segments: z
          .array(
            z
              .object({
                key: boundedShortString,
                label: boundedLabelString,
                count: z.number().int().min(0),
              })
              .strict()
          )
          .max(32)
          .optional(),
      })
      .strict()
      .optional(),
    userList: z
      .object({
        items: z
          .array(
            z
              .object({
                id: boundedShortString,
                name: boundedLabelString,
                email: z.string().max(254).optional(),
                segmentKey: boundedShortString.optional(),
                segmentLabel: boundedLabelString.optional(),
                statusKey: boundedShortString.optional(),
                statusLabel: boundedLabelString.optional(),
                activitySummary: boundedHintString.optional(),
                badges: z
                  .array(
                    z
                      .object({
                        label: z.string().min(1).max(64),
                        tone: z
                          .enum(["info", "accent", "warn", "ok", "neutral"])
                          .optional(),
                      })
                      .strict()
                  )
                  .max(10)
                  .optional(),
                createdAt: z.string().min(1).max(64),
                lastLoginAt: z.string().min(1).max(64).nullable(),
              })
              .strict()
          )
          .max(1000),
        limit: z.number().int().min(1).max(1000),
        truncated: z.boolean(),
        loadError: z.boolean(),
      })
      .strict()
      .optional(),
    adoption: z
      .array(
        z
          .object({
            key: boundedShortString,
            label: boundedLabelString,
            value: z.number().finite(),
            tone: z.enum(["default", "ok", "warn", "danger"]).optional(),
          })
          .strict()
      )
      .max(64)
      .optional(),
    series: z
      .array(
        z
          .object({
            key: boundedShortString,
            title: boundedLabelString,
            subtitle: boundedHintString.optional(),
            unit: z.string().min(1).max(32).optional(),
            points: z
              .array(
                z
                  .object({
                    day: boundedDayString,
                    value: z.number().finite().min(0),
                  })
                  .strict()
              )
              .max(400),
          })
          .strict()
      )
      .max(16)
      .optional(),
    breakdowns: z
      .array(
        z
          .object({
            key: boundedShortString,
            title: boundedLabelString,
            subtitle: boundedHintString.optional(),
            items: z
              .array(
                z
                  .object({
                    label: boundedLabelString,
                    count: z.number().int().min(0),
                  })
                  .strict()
              )
              .max(100),
          })
          .strict()
      )
      .max(16)
      .optional(),
  })
  .strict();

const VALID_SECRET = "pulse-report-secret-with-at-least-32-chars";

describe("Pulse snapshot auth", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects missing, short, or wrong Bearer tokens with 401 and no-store", async () => {
    vi.stubEnv("PULSE_REPORT_SECRET", VALID_SECRET);

    const noHeaderRes = await snapshotGet(
      new Request("http://localhost:3000/api/pulse/snapshot")
    );
    expect(noHeaderRes.status).toBe(401);
    expect(noHeaderRes.headers.get("cache-control")).toContain("no-store");
    expect(await noHeaderRes.json()).toEqual({ error: "unauthorized" });

    const wrongTokenRes = await snapshotGet(
      new Request("http://localhost:3000/api/pulse/snapshot", {
        headers: { Authorization: "Bearer wrong-secret-token-with-same-length-xx" },
      })
    );
    expect(wrongTokenRes.status).toBe(401);
    expect(wrongTokenRes.headers.get("cache-control")).toContain("no-store");

    vi.stubEnv("PULSE_REPORT_SECRET", "short-secret");
    const shortSecretReq = new Request("http://localhost:3000/api/pulse/snapshot", {
      headers: { Authorization: "Bearer short-secret" },
    });
    expect(isAuthorizedPulseSnapshotRequest(shortSecretReq)).toBe(false);
    const shortSecretRes = await snapshotGet(shortSecretReq);
    expect(shortSecretRes.status).toBe(401);
  });

  it("accepts a valid Bearer token >= 32 chars", () => {
    const req = new Request("http://localhost:3000/api/pulse/snapshot", {
      headers: { Authorization: `Bearer ${VALID_SECRET}` },
    });
    expect(
      isAuthorizedPulseSnapshotRequest(req, {
        NODE_ENV: "test",
        PULSE_REPORT_SECRET: VALID_SECRET,
      })
    ).toBe(true);
  });
});

describe("buildPulseSnapshot", () => {
  it("builds strict PulseProductSnapshotV1 without leaking passwordHash or secrets", async () => {
    const now = new Date("2026-12-21T15:00:00.000Z");
    let callIndex = 0;

    const fakeDb = {
      execute: vi.fn(async () => {
        callIndex += 1;
        switch (callIndex) {
          case 1:
            return { rows: [{ "?column?": 1 }] };
          case 2:
            return {
              rows: [{ total: 12, today: 2, last7d: 5, last30d: 10 }],
            };
          case 3:
            return { rows: [{ baseline: 2 }] };
          case 4:
            return {
              rows: [
                { day: "2026-12-19", count: 3 },
                { day: "2026-12-21", count: 2 },
              ],
            };
          case 5:
            return { rows: [{ active7d: 4, active30d: 8 }] };
          case 6:
            return {
              rows: [
                {
                  id: "00000000-0000-4000-8000-000000000001",
                  name: "Maria Silva",
                  emailNormalized: "maria@example.com",
                  active: true,
                  createdAt: new Date("2026-12-21T10:00:00.000Z"),
                  lastLoginAt: new Date("2026-12-21T12:00:00.000Z"),
                },
                {
                  id: "00000000-0000-4000-8000-000000000002",
                  name: "Joao Souza",
                  emailNormalized: "joao@example.com",
                  active: false,
                  createdAt: new Date("2026-12-19T10:00:00.000Z"),
                  lastLoginAt: null,
                },
              ],
            };
          case 7:
            return {
              rows: [
                {
                  jobs_active: 140,
                  jobs_total: 200,
                  sources_enabled: 4,
                  job_actions_total: 35,
                  applications_tracked: 9,
                },
              ],
            };
          case 8:
            return {
              rows: [
                {
                  sources_enabled: 4,
                  profiles_filled: 7,
                  documents_created: 11,
                  ai_credentials_configured: 2,
                  saved_jobs: 22,
                },
              ],
            };
          case 9:
            return { rows: [{ day: "2026-12-21", count: 5 }] };
          case 10:
            return { rows: [{ day: "2026-12-20", count: 4 }] };
          case 11:
            return {
              rows: [
                { key: "remote", count: 60 },
                { key: "hybrid", count: 20 },
                { key: "unknown", count: 3 },
              ],
            };
          case 12:
            return {
              rows: [
                { key: "junior", count: 30 },
                { key: "senior", count: 25 },
              ],
            };
          case 13:
            return {
              rows: Array.from({ length: 10 }, (_, index) => ({
                key: index === 0 ? "gupy" : `source-${index}`,
                count: 10 - index,
              })),
            };
          default:
            return { rows: [] };
        }
      }),
    } as unknown as AppDatabase;

    const snapshot = await buildPulseSnapshot({ db: fakeDb, now });
    const parsed = strictPulseSnapshotSchema.parse(snapshot);

    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.health.dbOk).toBe(true);
    expect(parsed.users?.total).toBe(12);
    expect(parsed.users?.dailyNew30d).toHaveLength(30);
    expect(parsed.users?.dailyNew30d.at(-1)).toEqual({
      day: "2026-12-21",
      count: 2,
    });
    expect(parsed.users?.growthTimeline.length).toBeGreaterThan(0);
    expect(parsed.users?.growthTimeline.at(-1)?.totalUsers).toBe(7);
    expect(parsed.userList?.items).toHaveLength(2);
    expect(parsed.userList?.items[0]?.statusKey).toBe("active");
    expect(parsed.userList?.items[1]?.statusKey).toBe("inactive");
    expect(parsed.userList?.items[1]?.lastLoginAt).toBeNull();

    const jobsSeries = parsed.series?.find((s) => s.key === "jobs_daily_30d");
    expect(jobsSeries?.unit).toBe("vagas");
    expect(jobsSeries?.points).toHaveLength(30);
    expect(jobsSeries?.points.at(-1)).toEqual({ day: "2026-12-21", value: 5 });
    expect(jobsSeries?.points[0]?.value).toBe(0);
    expect(jobsSeries?.points.at(-2)).toEqual({ day: "2026-12-20", value: 0 });

    const actionsSeries = parsed.series?.find(
      (s) => s.key === "job_actions_daily_30d"
    );
    expect(actionsSeries?.unit).toBe("ações");
    expect(actionsSeries?.points).toHaveLength(30);
    expect(actionsSeries?.points.at(-2)).toEqual({ day: "2026-12-20", value: 4 });
    expect(actionsSeries?.points.at(-1)).toEqual({ day: "2026-12-21", value: 0 });

    const workMode = parsed.breakdowns?.find((b) => b.key === "jobs_by_work_mode");
    expect(workMode?.items).toEqual([
      { label: "Remoto", count: 60 },
      { label: "Híbrido", count: 20 },
      { label: "Presencial", count: 0 },
      { label: "Não informado", count: 3 },
    ]);

    const seniority = parsed.breakdowns?.find((b) => b.key === "jobs_by_seniority");
    expect(seniority?.items).toContainEqual({ label: "Júnior", count: 30 });
    expect(seniority?.items).toContainEqual({ label: "Sênior", count: 25 });
    expect(seniority?.items).toHaveLength(7);

    const sources = parsed.breakdowns?.find((b) => b.key === "jobs_by_source");
    expect(sources?.items).toHaveLength(8);
    expect(sources?.items[0]).toEqual({ label: "Gupy", count: 10 });

    expect(JSON.stringify(parsed)).not.toContain("passwordHash");
    expect(JSON.stringify(parsed)).not.toContain("encryptedKey");
  });

  it("degrades gracefully without leaking raw DB errors", async () => {
    const failingDb = {
      execute: vi.fn(async () => {
        throw new Error("FATAL: password authentication failed for user secret_db");
      }),
    } as unknown as AppDatabase;

    const snapshot = await buildPulseSnapshot({ db: failingDb });
    const parsed = strictPulseSnapshotSchema.parse(snapshot);

    expect(parsed.health.dbOk).toBe(false);
    expect(parsed.userList).toEqual({
      items: [],
      limit: 200,
      truncated: false,
      loadError: true,
    });
    expect(JSON.stringify(parsed)).not.toContain("secret_db");
    expect(JSON.stringify(parsed)).not.toContain("password authentication failed");
  });
});

describe("Pulse hit proxy", () => {
  it("normalizes and filters invalid or excluded paths", () => {
    expect(normalizePulseHitPath("/vagas")).toBe("/vagas");
    expect(normalizePulseHitPath("/vagas?q=react")).toBe("/vagas?q=react");
    expect(normalizePulseHitPath("vagas")).toBeNull();
    expect(normalizePulseHitPath("/api/pulse/hit")).toBeNull();
    expect(normalizePulseHitPath("/_next/static/chunk.js")).toBeNull();
    expect(normalizePulseHitPath("/icon.svg")).toBeNull();
    expect(normalizePulseHitPath("/../etc/passwd")).toBeNull();
    expect(normalizePulseHitPath(`/${"a".repeat(256)}`)).toBeNull();
  });

  it("forwards valid same-origin hits and silences upstream errors", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const req = new Request("http://localhost:3000/api/pulse/hit", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Host: "localhost:3000",
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({ path: "/vagas" }),
    });

    await forwardPulseHit(req, {
      env: {
        NODE_ENV: "test",
        PULSE_INGEST_URL: "https://mutano-pulse.vercel.app/api/v1/ingest/hit",
        PULSE_SITE_KEY: "site_key_123",
      },
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://mutano-pulse.vercel.app/api/v1/ingest/hit");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Origin).toBe(
      "http://localhost:3000"
    );
    expect(JSON.parse(String(init.body))).toEqual({
      siteKey: "site_key_123",
      path: "/vagas",
    });

    const failingFetch = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      forwardPulseHit(
        new Request("http://localhost:3000/api/pulse/hit", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "http://localhost:3000",
            Host: "localhost:3000",
          },
          body: JSON.stringify({ path: "/perfil" }),
        }),
        {
          env: {
            NODE_ENV: "test",
            PULSE_INGEST_URL: "https://mutano-pulse.vercel.app/api/v1/ingest/hit",
            PULSE_SITE_KEY: "site_key_123",
          },
          fetchFn: failingFetch as unknown as typeof fetch,
        }
      )
    ).resolves.toBeUndefined();
  });

  it("ignores cross-origin, oversized (>512B), and excluded paths and returns 204", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));

    await forwardPulseHit(
      new Request("http://localhost:3000/api/pulse/hit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          Host: "localhost:3000",
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({ path: "/vagas" }),
      }),
      {
        env: {
          NODE_ENV: "test",
          PULSE_INGEST_URL: "https://mutano-pulse.vercel.app/api/v1/ingest/hit",
          PULSE_SITE_KEY: "site_key_123",
        },
        fetchFn: fetchMock as unknown as typeof fetch,
      }
    );

    await forwardPulseHit(
      new Request("http://localhost:3000/api/pulse/hit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Host: "localhost:3000",
        },
        body: JSON.stringify({ path: `/${"x".repeat(520)}` }),
      }),
      {
        env: {
          NODE_ENV: "test",
          PULSE_INGEST_URL: "https://mutano-pulse.vercel.app/api/v1/ingest/hit",
          PULSE_SITE_KEY: "site_key_123",
        },
        fetchFn: fetchMock as unknown as typeof fetch,
      }
    );

    expect(fetchMock).not.toHaveBeenCalled();

    const routeRes = await hitPost(
      new Request("http://localhost:3000/api/pulse/hit", {
        method: "POST",
        body: JSON.stringify({ path: "/vagas" }),
      })
    );
    expect(routeRes.status).toBe(204);
    expect(routeRes.headers.get("cache-control")).toContain("no-store");
  });
});
