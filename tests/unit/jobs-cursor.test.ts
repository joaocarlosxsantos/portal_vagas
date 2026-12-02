import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ConflictError, ValidationError } from "@/lib/errors";
import {
  computeCanonicalFilterHash,
  CURSOR_TTL_MS,
  signCursorToken,
  verifyAndDecodeCursor,
} from "@/services/jobs/cursor";

const TEST_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  CSRF_SECRET: "a".repeat(64),
  CRON_SECRET: "b".repeat(64),
  RATE_LIMIT_HMAC_SECRET: "c".repeat(64),
  INGEST_HMAC_SECRET: "d".repeat(64),
} as unknown as NodeJS.ProcessEnv;

describe("jobs HMAC cursor", () => {
  it("assina, verifica e decodifica cursor amarrado ao usuário, endpoint, filtros e sort", () => {
    const userId = randomUUID();
    const jobId = randomUUID();
    const now = new Date("2026-12-01T15:00:00.000Z");
    const filterHash = computeCanonicalFilterHash({ stack: ["dotnet"], sort: "newest" });

    const token = signCursorToken(
      {
        endpoint: "jobs",
        userId,
        filterHash,
        sort: "newest",
        asOf: "2026-12-01T14:59:00.000Z",
        last: {
          kind: "newest",
          publishedAt: "2026-11-30T10:00:00.000Z",
          id: jobId,
        },
        now,
      },
      { env: TEST_ENV }
    );

    const decoded = verifyAndDecodeCursor(
      token,
      {
        endpoint: "jobs",
        userId,
        filterHash,
        sort: "newest",
        now: new Date(now.getTime() + 60_000),
      },
      { env: TEST_ENV }
    );

    expect(decoded.userId).toBe(userId);
    expect(decoded.last).toEqual({
      kind: "newest",
      publishedAt: "2026-11-30T10:00:00.000Z",
      id: jobId,
    });
  });

  it("retorna 400 para cursor adulterado ou expirado após 15 minutos", () => {
    const userId = randomUUID();
    const filterHash = computeCanonicalFilterHash({ sort: "newest" });
    const now = new Date("2026-12-01T15:00:00.000Z");

    const token = signCursorToken(
      {
        endpoint: "jobs",
        userId,
        filterHash,
        sort: "newest",
        asOf: now.toISOString(),
        last: {
          kind: "newest",
          publishedAt: null,
          id: randomUUID(),
        },
        now,
      },
      { env: TEST_ENV }
    );

    const tampered = `${token.slice(0, -2)}aa`;
    expect(() =>
      verifyAndDecodeCursor(
        tampered,
        { endpoint: "jobs", userId, filterHash, sort: "newest", now },
        { env: TEST_ENV }
      )
    ).toThrow(ValidationError);

    expect(() =>
      verifyAndDecodeCursor(
        token,
        {
          endpoint: "jobs",
          userId,
          filterHash,
          sort: "newest",
          now: new Date(now.getTime() + CURSOR_TTL_MS + 1000),
        },
        { env: TEST_ENV }
      )
    ).toThrow(ValidationError);
  });

  it("retorna 409 quando cursor pertence a outra conta, outro filtro, outro endpoint ou outro sort", () => {
    const userA = randomUUID();
    const userB = randomUUID();
    const filterA = computeCanonicalFilterHash({ stack: ["dotnet"] });
    const filterB = computeCanonicalFilterHash({ stack: ["python"] });
    const now = new Date("2026-12-01T15:00:00.000Z");

    const token = signCursorToken(
      {
        endpoint: "jobs",
        userId: userA,
        filterHash: filterA,
        sort: "newest",
        asOf: now.toISOString(),
        last: { kind: "newest", publishedAt: null, id: randomUUID() },
        now,
      },
      { env: TEST_ENV }
    );

    expect(() =>
      verifyAndDecodeCursor(
        token,
        { endpoint: "jobs", userId: userB, filterHash: filterA, sort: "newest", now },
        { env: TEST_ENV }
      )
    ).toThrow(ConflictError);

    expect(() =>
      verifyAndDecodeCursor(
        token,
        { endpoint: "jobs", userId: userA, filterHash: filterB, sort: "newest", now },
        { env: TEST_ENV }
      )
    ).toThrow(ConflictError);

    expect(() =>
      verifyAndDecodeCursor(
        token,
        { endpoint: "jobs", userId: userA, filterHash: filterA, sort: "salary_desc", now },
        { env: TEST_ENV }
      )
    ).toThrow(ConflictError);

    expect(() =>
      verifyAndDecodeCursor(
        token,
        {
          endpoint: "me_job_actions",
          userId: userA,
          filterHash: filterA,
          sort: "actions_default",
          now,
        },
        { env: TEST_ENV }
      )
    ).toThrow(ConflictError);
  });
});
