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

  it("preserva precisão exata de 6 dígitos de microssegundos em asOf, publishedAt e statusUpdatedAt", () => {
    const userId = randomUUID();
    const jobId = randomUUID();
    const filterHash = computeCanonicalFilterHash({ sort: "newest" });
    const now = new Date("2026-12-02T05:00:00.000Z");

    const asOfMicros = "2026-12-02T05:00:00.123456Z";
    const publishedMicros = "2026-12-02T05:00:00.123100Z";
    const statusMicros = "2026-12-02T05:00:00.123900Z";

    const jobsCursor = signCursorToken(
      {
        endpoint: "jobs",
        userId,
        filterHash,
        sort: "newest",
        asOf: asOfMicros,
        last: {
          kind: "newest",
          publishedAt: publishedMicros,
          id: jobId,
        },
        now,
      },
      { env: TEST_ENV }
    );

    const decodedJobs = verifyAndDecodeCursor(
      jobsCursor,
      { endpoint: "jobs", userId, filterHash, sort: "newest", now },
      { env: TEST_ENV }
    );
    expect(decodedJobs.asOf).toBe(asOfMicros);
    expect(decodedJobs.last).toEqual({
      kind: "newest",
      publishedAt: publishedMicros,
      id: jobId,
    });

    const actionsCursor = signCursorToken(
      {
        endpoint: "me_job_actions",
        userId,
        filterHash,
        sort: "actions_default",
        asOf: asOfMicros,
        last: {
          kind: "actions_default",
          statusUpdatedAt: statusMicros,
          jobId,
        },
        now,
      },
      { env: TEST_ENV }
    );

    const decodedActions = verifyAndDecodeCursor(
      actionsCursor,
      {
        endpoint: "me_job_actions",
        userId,
        filterHash,
        sort: "actions_default",
        now,
      },
      { env: TEST_ENV }
    );
    expect(decodedActions.asOf).toBe(asOfMicros);
    expect(decodedActions.last).toEqual({
      kind: "actions_default",
      statusUpdatedAt: statusMicros,
      jobId,
    });

    // Rejeita >6 dígitos fracionários ou offset não-UTC
    for (const badTs of [
      "2026-12-02T05:00:00.1234567Z",
      "2026-12-02T05:00:00.123456+00:00",
      "2026-13-02T05:00:00.123456Z",
    ]) {
      const badPayload = Buffer.from(
        JSON.stringify({
          v: 1,
          endpoint: "jobs",
          userId,
          filterHash,
          sort: "newest",
          asOf: badTs,
          last: { kind: "newest", publishedAt: badTs, id: jobId },
          expiresAt: new Date(now.getTime() + 60_000).toISOString(),
        }),
        "utf8"
      ).toString("base64url");
      expect(() =>
        verifyAndDecodeCursor(
          `${badPayload}.invalid`,
          { endpoint: "jobs", userId, filterHash, sort: "newest", now },
          { env: TEST_ENV }
        )
      ).toThrow(ValidationError);
    }
  });
});
