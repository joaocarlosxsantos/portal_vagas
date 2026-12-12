import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { createFakeSourceAdapter, createTestAdapterRegistry } from "@/adapters/fake";
import { closeDbPools } from "@/db/client";
import { assertSafeTestTarget } from "@/db/guard";
import {
  ensureAllowlistedSourcesInDb,
  enqueueSourceRunIdempotent,
  type AllowlistedSourceSeed,
} from "@/db/repositories/sync-runs";
import { withAuthRoute } from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";
import { handleRegisterRequest } from "@/services/auth/register";
import {
  generateSessionToken,
  handleGetCsrfRequest,
  hashSessionToken,
} from "@/services/auth/session";
import { handleSearchJobsRequest } from "@/services/jobs/search";
import { hashRateLimitKey } from "@/services/security/rate-limit";
import { runSyncRetentionCleanup } from "@/services/sync/cleanup";
import { handleCronSyncRequest } from "@/services/sync/cron";
import {
  claimNextRunnableSyncLease,
  recoverExpiredLeases,
} from "@/services/sync/claim";
import {
  ensureSyncSlots,
  SYNC_SLOT_BUCKET_TYPE,
  SYNC_SLOT_KEY_HASHES,
  SYNC_SLOT_WINDOW_START,
} from "@/services/sync/leases";
import {
  enqueueManualSourceRefresh,
} from "@/services/sync/enqueue";
import { handlePostRefreshSourceRequest } from "@/services/sync/refresh";
import { SyncAdapterError } from "@/services/sync/retry";
import { executeClaimedBatch } from "@/services/sync/run-batch";
import {
  HASH_SLOT_BUCKET_TYPE,
  HASH_SLOT_KEY_HASHES,
  HASH_SLOT_WINDOW_START,
  ensureHashSlots,
} from "@/db/repositories/rate-limits";
import type { SourceRefreshResponseDto } from "@/services/sync/schemas";

let appPool: Pool;
let syncPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

const createdEmails: string[] = [];
const createdSourceIds: string[] = [];

function makeTestIp(): string {
  const oct3 = Math.floor(Math.random() * 200) + 10;
  const oct4 = Math.floor(Math.random() * 200) + 10;
  return `198.51.${oct3}.${oct4}`;
}

function extractSetCookies(response: Response): Map<string, string> {
  const map = new Map<string, string>();
  const getSetCookie = (
    response.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const cookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  for (const line of cookies) {
    const firstPart = line.split(";", 1)[0] ?? "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      map.set(firstPart.slice(0, eqIdx), firstPart.slice(eqIdx + 1));
    }
  }
  return map;
}

async function createSessionWithCsrf(prefix: string): Promise<{
  userId: string;
  email: string;
  cookieHeader: string;
  csrfToken: string;
}> {
  const clientIp = makeTestIp();
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  const password = "Senha!Forte#SyncQueue2026";
  createdEmails.push(email);

  const csrfPreRes = await withAuthRoute(() =>
    handleGetCsrfRequest(new Request("http://localhost:3000/api/v1/auth/csrf"), {
      pool: appPool,
      env: testEnv,
      clientIp,
    })
  );
  const { csrfToken: anonCsrfToken } = (await csrfPreRes.json()) as {
    csrfToken: string;
  };
  const anonCsrfCookie = extractSetCookies(csrfPreRes).get("portal_csrf")!;

  await withAuthRoute(() =>
    handleRegisterRequest(
      new Request("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": anonCsrfToken,
          cookie: `portal_csrf=${anonCsrfCookie}`,
        },
        body: JSON.stringify({ name: `Sync ${prefix}`, email, password }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );

  const loginRes = await withAuthRoute(() =>
    handleLoginRequest(
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": anonCsrfToken,
          cookie: `portal_csrf=${anonCsrfCookie}`,
        },
        body: JSON.stringify({ email, password }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  expect(loginRes.status).toBe(200);
  const loginCookies = extractSetCookies(loginRes);
  const loginBody = (await loginRes.json()) as { user: { id: string } };
  const sessionCookie = loginCookies.get("portal_session")!;
  const sessionCsrfCookie = loginCookies.get("portal_csrf")!;

  const csrfSessionRes = await withAuthRoute(() =>
    handleGetCsrfRequest(
      new Request("http://localhost:3000/api/v1/auth/csrf", {
        headers: {
          cookie: `portal_session=${sessionCookie}; portal_csrf=${sessionCsrfCookie}`,
        },
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  const { csrfToken } = (await csrfSessionRes.json()) as { csrfToken: string };
  const updatedCsrfCookie =
    extractSetCookies(csrfSessionRes).get("portal_csrf") ?? sessionCsrfCookie;

  return {
    userId: loginBody.user.id,
    email,
    cookieHeader: `portal_session=${sessionCookie}; portal_csrf=${updatedCsrfCookie}`,
    csrfToken,
  };
}

async function createBurstSessionWithCsrf(prefix: string): Promise<{
  userId: string;
  email: string;
  cookieHeader: string;
  csrfToken: string;
}> {
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  createdEmails.push(email);

  const userRes = await migratorClient.query<{ id: string }>(
    `INSERT INTO app.users (name, email_normalized, password_hash, active)
     VALUES ($1, $2, 'scrypt$fixture$v1$0000000000000000$00000000000000000000000000000000', true)
     RETURNING id`,
    [`Burst ${prefix}`, email]
  );
  const userId = userRes.rows[0]!.id;
  const rawToken = generateSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  await migratorClient.query(
    `INSERT INTO app.sessions (user_id, token_hash, expires_at)
     VALUES ($1::uuid, $2, clock_timestamp() + interval '1 day')`,
    [userId, tokenHash]
  );

  const csrfRes = await withAuthRoute(() =>
    handleGetCsrfRequest(
      new Request("http://localhost:3000/api/v1/auth/csrf", {
        headers: {
          cookie: `portal_session=${rawToken}`,
        },
      }),
      { pool: appPool, env: testEnv, clientIp: makeTestIp() }
    )
  );
  expect(csrfRes.status).toBe(200);
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const csrfCookie = extractSetCookies(csrfRes).get("portal_csrf")!;

  return {
    userId,
    email,
    cookieHeader: `portal_session=${rawToken}; portal_csrf=${csrfCookie}`,
    csrfToken,
  };
}

async function createSyntheticSource(options: {
  key?: string;
  enabled?: boolean;
  ttlSeconds?: number;
  lastSuccessAtSql?: string;
  nextRefreshAtSql?: string;
  breakerState?: "closed" | "open" | "half_open";
  breakerUntilSql?: string;
  failureCount?: number;
}): Promise<string> {
  const key = options.key ?? `sync-qa07-${randomUUID().slice(0, 8)}`;
  const res = await migratorClient.query<{ id: string }>(
    `INSERT INTO app.job_sources (
       key, tenant, scope_key, adapter_type, trusted_hosts,
       enabled, ttl_seconds, last_success_at, next_refresh_at,
       breaker_state, breaker_until, failure_count
     ) VALUES (
       $1, '', 'default', 'http_json', ARRAY['example.invalid'],
       $2, $3, ${options.lastSuccessAtSql ?? "NULL"}, ${options.nextRefreshAtSql ?? "NULL"},
       $4::app.breaker_state, ${options.breakerUntilSql ?? "NULL"}, $5
     )
     RETURNING id`,
    [
      key,
      options.enabled ?? true,
      options.ttlSeconds ?? 7200,
      options.breakerState ?? "closed",
      options.failureCount ?? 0,
    ]
  );
  const id = res.rows[0]!.id;
  createdSourceIds.push(id);
  return id;
}

async function cleanupSources(sourceIds: readonly string[]): Promise<void> {
  if (sourceIds.length === 0) return;
  await migratorClient.query(
    "DELETE FROM app.ingest_receipts WHERE source_id = ANY($1::uuid[])",
    [sourceIds]
  );
  await migratorClient.query(
    "DELETE FROM app.sync_runs WHERE source_id = ANY($1::uuid[])",
    [sourceIds]
  );
  await migratorClient.query(
    "DELETE FROM app.job_source_listings WHERE source_id = ANY($1::uuid[])",
    [sourceIds]
  );
  await migratorClient.query(
    "DELETE FROM app.jobs WHERE primary_source_id = ANY($1::uuid[])",
    [sourceIds]
  );
  await migratorClient.query(
    "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
    [sourceIds]
  );
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const syncTarget = assertSafeTestTarget(process.env, "TEST_SYNC_DATABASE_URL");
  const migTarget = assertSafeTestTarget(
    process.env,
    "TEST_DATABASE_MIGRATION_URL"
  );

  appPool = new Pool({
    connectionString: appTarget.url,
    max: 6,
    connectionTimeoutMillis: 5000,
  });
  syncPool = new Pool({
    connectionString: syncTarget.url,
    max: 6,
    connectionTimeoutMillis: 5000,
  });
  migratorClient = new Client({
    connectionString: migTarget.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");

  testEnv = {
    ...process.env,
    NODE_ENV: "test",
    APP_ENV: "test",
    APP_ORIGIN: "http://localhost:3000",
    SIGNUP_MODE: "open",
    SYNC_ENABLED: "true",
    DATABASE_URL: appTarget.url,
    SYNC_DATABASE_URL: syncTarget.url,
  };
});

afterEach(async () => {
  const ids = createdSourceIds.splice(0, createdSourceIds.length);
  await cleanupSources(ids);
});

afterAll(async () => {
  await cleanupSources(createdSourceIds);
  if (createdEmails.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails]
    );
  }
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type NOT IN ('hash_slot', 'sync_slot') AND expires_at > now() - interval '2 hours'"
  );
  await closeDbPools();
  await appPool?.end();
  await syncPool?.end();
  await migratorClient?.end();
});

describe("QA07: fila durável, cron diário, refresh after(), retry/breaker, tombstone e cleanup", () => {
  it("valida 503 sync_disabled, 404 desabilitada, 202 fresh/breaker_open, cota 60s global entre fontes e 202 before after()", async () => {
    const staleKey1 = `stale1-${randomUUID().slice(0, 8)}`;
    const staleId1 = await createSyntheticSource({ key: staleKey1, enabled: true });
    const staleId2 = await createSyntheticSource({ enabled: true });
    const disabledId = await createSyntheticSource({ enabled: false });
    const freshId = await createSyntheticSource({
      enabled: true,
      lastSuccessAtSql: "clock_timestamp() - interval '5 minutes'",
      nextRefreshAtSql: "clock_timestamp() + interval '1 hour'",
    });
    const breakerOpenId = await createSyntheticSource({
      enabled: true,
      breakerState: "open",
      breakerUntilSql: "clock_timestamp() + interval '20 minutes'",
      failureCount: 3,
    });

    const userA = await createSessionWithCsrf("refresh-a");
    const makeRefreshReq = (
      id: string,
      session = userA
    ): [Request, string] => [
      new Request(`http://localhost:3000/api/v1/sources/${id}/refresh`, {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": session.csrfToken,
          cookie: session.cookieHeader,
        },
        body: JSON.stringify({}),
      }),
      id,
    ];

    // SYNC_ENABLED=false -> 503 sync_disabled
    const disabledEnvRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(staleId1);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: { ...testEnv, SYNC_ENABLED: "false" },
      });
    });
    expect(disabledEnvRes.status).toBe(503);
    const disabledEnvBody = (await disabledEnvRes.json()) as {
      error: { code: string };
    };
    expect(disabledEnvBody.error.code).toBe("sync_disabled");

    // Fonte desabilitada ou UUID inexistente -> 404
    const notFoundRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(disabledId);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: testEnv,
      });
    });
    expect(notFoundRes.status).toBe(404);

    // Fonte fresh e breaker_open retornam 202 sem agendar after() nem queimar cota de aceite
    const scheduledFresh: Array<Promise<void>> = [];
    const freshRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(freshId);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: testEnv,
        scheduleAfter: (task) => {
          scheduledFresh.push(task());
        },
      });
    });
    expect(freshRes.status).toBe(202);
    expect((await freshRes.json()) as SourceRefreshResponseDto).toMatchObject({
      sourceId: freshId,
      queued: false,
      runId: null,
      reason: "fresh",
    });
    expect(scheduledFresh).toHaveLength(0);

    const breakerRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(breakerOpenId);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: testEnv,
        scheduleAfter: (task) => {
          scheduledFresh.push(task());
        },
      });
    });
    expect(breakerRes.status).toBe(202);
    expect((await breakerRes.json()) as SourceRefreshResponseDto).toMatchObject({
      sourceId: breakerOpenId,
      queued: false,
      runId: null,
      reason: "breaker_open",
    });
    expect(scheduledFresh).toHaveLength(0);

    // Refresh válido retorna 202 ANTES da coleta lenta terminar
    let adapterFinished = false;
    const afterTasks: Array<Promise<void>> = [];
    const startedAt = Date.now();
    const okRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(staleId1);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: testEnv,
        adapterRegistry: createTestAdapterRegistry({
          [staleKey1]: createFakeSourceAdapter({
            fetchBatch: async () => {
              await new Promise((r) => setTimeout(r, 250));
              adapterFinished = true;
              return {
                items: [],
                nextCursor: null,
                hasMore: false,
                scopeAuthoritative: false,
              };
            },
          }),
        }),
        scheduleAfter: (task) => {
          afterTasks.push(task());
        },
      });
    });
    const elapsedMs = Date.now() - startedAt;
    expect(okRes.status).toBe(202);
    expect(adapterFinished).toBe(false);
    expect(elapsedMs).toBeLessThan(2000);
    const okDto = (await okRes.json()) as SourceRefreshResponseDto;
    expect(okDto.queued).toBe(true);
    expect(okDto.reason).toBe("queued");
    expect(okDto.runId).toBeTruthy();
    expect(afterTasks).toHaveLength(1);

    // Mesmo usuário tentando OUTRA fonte dentro de 60s recebe 429 Retry-After
    const rateLimitedRes = await withAuthRoute(() => {
      const [req, id] = makeRefreshReq(staleId2);
      return handlePostRefreshSourceRequest(req, id, {
        pool: appPool,
        syncPool,
        env: testEnv,
      });
    });
    expect(rateLimitedRes.status).toBe(429);
    expect(Number(rateLimitedRes.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);

    // 10 usuários distintos em paralelo na mesma fonte: 1 aceito (202 queued) e 9 limitados pelo cooldown por fonte (429 Retry-After)
    await Promise.all(afterTasks);
    const burstSourceKey = `burst-${randomUUID().slice(0, 8)}`;
    const burstSourceId = await createSyntheticSource({
      key: burstSourceKey,
      enabled: true,
    });
    const burstUsers: Array<Awaited<ReturnType<typeof createBurstSessionWithCsrf>>> = [];
    for (let idx = 0; idx < 10; idx += 1) {
      burstUsers.push(await createBurstSessionWithCsrf(`burst-${idx}`));
    }
    const burstAfterTasks: Array<Promise<void>> = [];
    try {
      const burstResponses = await Promise.all(
        burstUsers.map((u) =>
          withAuthRoute(() => {
            const [req, id] = makeRefreshReq(burstSourceId, u);
            return handlePostRefreshSourceRequest(req, id, {
              pool: appPool,
              syncPool,
              env: testEnv,
              adapterRegistry: createTestAdapterRegistry({
                [burstSourceKey]: createFakeSourceAdapter({
                  fetchBatch: async () => {
                    await new Promise((r) => setTimeout(r, 150));
                    return { items: [], nextCursor: null, hasMore: false };
                  },
                }),
              }),
              scheduleAfter: (task) => {
                burstAfterTasks.push(task());
              },
            });
          })
        )
      );

      const acceptedResponses = burstResponses.filter((r) => r.status === 202);
      const rateLimitedResponses = burstResponses.filter((r) => r.status === 429);
      expect(acceptedResponses).toHaveLength(1);
      expect(rateLimitedResponses).toHaveLength(9);

      const acceptedDto = (await acceptedResponses[0]!.json()) as SourceRefreshResponseDto;
      expect(acceptedDto).toMatchObject({
        sourceId: burstSourceId,
        queued: true,
        reason: "queued",
      });
      expect(acceptedDto.runId).toBeTruthy();

      for (const limitedRes of rateLimitedResponses) {
        expect(Number(limitedRes.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
        const limitedBody = (await limitedRes.json()) as {
          error: { code: string };
        };
        expect(limitedBody.error.code).toBe("rate_limited");
      }

      expect(burstAfterTasks).toHaveLength(1);
    } finally {
      await Promise.allSettled(burstAfterTasks);
    }

    // 10 enfileiramentos concorrentes na camada de fila para a mesma fonte produzem estritamente 1 runId ativo
    const queueBurstSourceId = await createSyntheticSource({ enabled: true });
    const queueOutcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        enqueueManualSourceRefresh({
          sourceId: queueBurstSourceId,
          syncPool,
          env: testEnv,
        })
      )
    );
    const uniqueRunIds = new Set(queueOutcomes.map((d) => d.runId));
    expect(uniqueRunIds.size).toBe(1);
    expect(queueOutcomes.every((d) => d.queued && Boolean(d.runId))).toBe(true);
    expect(
      queueOutcomes.filter((d) => d.reason === "queued" && d.shouldScheduleAfter)
    ).toHaveLength(1);
    expect(
      queueOutcomes.filter(
        (d) => d.reason === "already_queued" && !d.shouldScheduleAfter
      )
    ).toHaveLength(9);
  });

  it("continua paginação sem marcar fresh prematuramente e só aplica tombstone após 2 varreduras completas autoritativas", async () => {
    const sourceKey = `pag-tomb-${randomUUID().slice(0, 8)}`;
    const sourceId = await createSyntheticSource({ key: sourceKey, enabled: true });

    const jobAUrl = `https://example.invalid/jobs/a-${randomUUID()}?utm_source=test&gh_jid=101`;
    const jobBUrl = `https://example.invalid/jobs/b-${randomUUID()}?gh_jid=202`;
    const makeDraft = (extId: string, url: string, title: string) => ({
      externalId: extId,
      canonicalUrl: url,
      title,
      company: "Acme Sync",
      descriptionText: `Descrição de ${title}`,
      stackTags: ["typescript"],
      contractType: "clt" as const,
      workMode: "remote" as const,
      seniority: "junior" as const,
      country: "BR",
      location: "Remoto",
      eligibleCountries: ["BR"],
      salaryMin: "6000.00",
      salaryMax: "9000.00",
      currency: "BRL",
      salaryPeriod: "month" as const,
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
      expiresAt: null,
      contentHash: "",
    });

    let scanMode: "seed_two_pages" | "partial_missing_a" | "auth_missing_a" = "seed_two_pages";

    const adapter = createFakeSourceAdapter({
      fetchBatch: async ({ cursor }) => {
        if (scanMode === "seed_two_pages") {
          if (!cursor) {
            return {
              items: [makeDraft("ext-a", jobAUrl, "Vaga A")],
              nextCursor: { page: 2 },
              hasMore: true,
              scopeAuthoritative: false,
            };
          }
          return {
            items: [makeDraft("ext-b", jobBUrl, "Vaga B")],
            nextCursor: null,
            hasMore: false,
            scopeAuthoritative: true,
          };
        }

        if (scanMode === "partial_missing_a") {
          return {
            items: [makeDraft("ext-b", jobBUrl, "Vaga B")],
            nextCursor: null,
            hasMore: false,
            scopeAuthoritative: false,
          };
        }

        return {
          items: [makeDraft("ext-b", jobBUrl, "Vaga B")],
          nextCursor: null,
          hasMore: false,
          scopeAuthoritative: true,
        };
      },
    });
    const registry = createTestAdapterRegistry({ [sourceKey]: adapter });

    // Run 1, Página 1 -> volta a queued, NÃO marca last_success_at
    const { runId: run1Id } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
    const lease1 = await claimNextRunnableSyncLease(syncPool, { runId: run1Id });
    expect(lease1).not.toBeNull();
    const resP1 = await executeClaimedBatch(syncPool, lease1!, {
      adapterRegistry: registry,
      deadlineMs: Date.now() + 15_000,
    });
    expect(resP1.outcome).toBe("continued");

    const afterP1Source = await migratorClient.query<{ last_success_at: Date | null }>(
      "SELECT last_success_at FROM app.job_sources WHERE id = $1::uuid",
      [sourceId]
    );
    expect(afterP1Source.rows[0]?.last_success_at).toBeNull();

    // Run 1, Página 2 -> succeeded e marca last_success_at
    const lease2 = await claimNextRunnableSyncLease(syncPool, { runId: run1Id });
    expect(lease2).not.toBeNull();
    expect(lease2!.run.cursor).toEqual({ page: 2 });
    const resP2 = await executeClaimedBatch(syncPool, lease2!, {
      adapterRegistry: registry,
      deadlineMs: Date.now() + 15_000,
    });
    expect(resP2.outcome).toBe("succeeded");

    // Checa normalização de URL (utm_source removido, gh_jid mantido)
    const jobsState1 = await migratorClient.query<{ canonical_url: string; is_active: boolean }>(
      "SELECT canonical_url, is_active FROM app.jobs WHERE primary_source_id = $1::uuid ORDER BY title",
      [sourceId]
    );
    expect(jobsState1.rows).toHaveLength(2);
    expect(jobsState1.rows[0]!.canonical_url).not.toContain("utm_source");
    expect(jobsState1.rows[0]!.canonical_url).toContain("gh_jid=101");

    // Feed parcial não incrementa missed_scans nem desativa Vaga A
    scanMode = "partial_missing_a";
    const cronPartial = await handleCronSyncRequest(
      new Request("http://localhost:3000/api/internal/cron/sync", {
        headers: { Authorization: `Bearer ${testEnv.CRON_SECRET}` },
      }),
      {
        env: testEnv,
        syncPool,
        adapterRegistry: registry,
        runCleanup: false,
        ensureDefaultSources: false,
      }
    );
    expect(cronPartial.status).toBe(200);
    // Reset next_refresh_at para permitir próxima execução no teste
    await migratorClient.query(
      "UPDATE app.job_sources SET next_refresh_at = clock_timestamp() - interval '1 minute' WHERE id = $1::uuid",
      [sourceId]
    );
    // Ainda está com missed_scans = 0
    const listingAfterPartial = await migratorClient.query<{ missed_scans: number; active: boolean }>(
      "SELECT missed_scans, active FROM app.job_source_listings WHERE source_id = $1::uuid AND external_id = 'ext-a'",
      [sourceId]
    );
    expect(listingAfterPartial.rows[0]).toEqual({ missed_scans: 0, active: true });

    // Varredura autoritativa completa #1 ausente -> missed_scans = 1, ainda ativa!
    scanMode = "auth_missing_a";
    const { runId: auth1 } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
    const lAuth1 = await claimNextRunnableSyncLease(syncPool, { runId: auth1 });
    await executeClaimedBatch(syncPool, lAuth1!, {
      adapterRegistry: registry,
      deadlineMs: Date.now() + 15_000,
    });
    const afterAuth1 = await migratorClient.query<{ missed_scans: number; active: boolean }>(
      "SELECT missed_scans, active FROM app.job_source_listings WHERE source_id = $1::uuid AND external_id = 'ext-a'",
      [sourceId]
    );
    expect(afterAuth1.rows[0]).toEqual({ missed_scans: 1, active: true });

    // Varredura autoritativa completa #2 ausente -> missed_scans = 2, active = false e job.is_active = false!
    const { runId: auth2 } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
    const lAuth2 = await claimNextRunnableSyncLease(syncPool, { runId: auth2 });
    const resAuth2 = await executeClaimedBatch(syncPool, lAuth2!, {
      adapterRegistry: registry,
      deadlineMs: Date.now() + 15_000,
    });
    expect(resAuth2.deactivatedJobs).toBe(1);

    const jobAStatus = await migratorClient.query<{ is_active: boolean }>(
      "SELECT is_active FROM app.jobs WHERE primary_source_id = $1::uuid AND title = 'Vaga A'",
      [sourceId]
    );
    expect(jobAStatus.rows[0]?.is_active).toBe(false);
    const jobBStatus = await migratorClient.query<{ is_active: boolean }>(
      "SELECT is_active FROM app.jobs WHERE primary_source_id = $1::uuid AND title = 'Vaga B'",
      [sourceId]
    );
    expect(jobBStatus.rows[0]?.is_active).toBe(true);
  });

  it("trata 429 Retry-After longo (defer), 403 breaker imediato e oversize sem corromper catálogo", async () => {
    const rateKey = `rate429-${randomUUID().slice(0, 8)}`;
    const rateSourceId = await createSyntheticSource({ key: rateKey, enabled: true });

    const { runId: r1 } = await enqueueSourceRunIdempotent(syncPool, rateSourceId, "default");
    const l1 = await claimNextRunnableSyncLease(syncPool, { runId: r1 });
    const res429 = await executeClaimedBatch(syncPool, l1!, {
      deadlineMs: Date.now() + 15_000,
      adapterRegistry: createTestAdapterRegistry({
        [rateKey]: createFakeSourceAdapter({
          fetchBatch: async () => {
            throw new SyncAdapterError({
              category: "rate_limit",
              errorCode: "http_429",
              message: "Too Many Requests",
              httpStatus: 429,
              retryAfterSeconds: 3600,
            });
          },
        }),
      }),
    });
    expect(res429.outcome).toBe("deferred");

    const deferredRow = await migratorClient.query<{
      state: string;
      next_attempt_at: Date | null;
      error_code: string | null;
    }>("SELECT state, next_attempt_at, error_code FROM app.sync_runs WHERE id = $1::uuid", [r1]);
    expect(deferredRow.rows[0]?.state).toBe("queued");
    expect(deferredRow.rows[0]?.next_attempt_at).not.toBeNull();
    expect(deferredRow.rows[0]?.error_code).toBe("http_429");

    // 403 abre circuito imediatamente
    const authErrKey = `auth403-${randomUUID().slice(0, 8)}`;
    const authErrId = await createSyntheticSource({ key: authErrKey, enabled: true });
    const { runId: r403 } = await enqueueSourceRunIdempotent(syncPool, authErrId, "default");
    const l403 = await claimNextRunnableSyncLease(syncPool, { runId: r403 });
    const res403 = await executeClaimedBatch(syncPool, l403!, {
      deadlineMs: Date.now() + 15_000,
      adapterRegistry: createTestAdapterRegistry({
        [authErrKey]: createFakeSourceAdapter({
          fetchBatch: async () => {
            throw new SyncAdapterError({
              category: "auth_blocked",
              errorCode: "http_403",
              message: "Forbidden",
              httpStatus: 403,
            });
          },
        }),
      }),
    });
    expect(res403.outcome).toBe("failed");

    const breakerRow = await migratorClient.query<{
      breaker_state: string;
      breaker_until: Date | null;
    }>("SELECT breaker_state, breaker_until FROM app.job_sources WHERE id = $1::uuid", [authErrId]);
    expect(breakerRow.rows[0]?.breaker_state).toBe("open");
    expect(breakerRow.rows[0]?.breaker_until).not.toBeNull();

    // Oversize falha como payload_oversize sem gravar
    const overKey = `over-${randomUUID().slice(0, 8)}`;
    const overId = await createSyntheticSource({ key: overKey, enabled: true });
    const { runId: rOver } = await enqueueSourceRunIdempotent(syncPool, overId, "default");
    const lOver = await claimNextRunnableSyncLease(syncPool, { runId: rOver });
    const resOver = await executeClaimedBatch(syncPool, lOver!, {
      deadlineMs: Date.now() + 15_000,
      adapterRegistry: createTestAdapterRegistry({
        [overKey]: createFakeSourceAdapter({
          fetchBatch: async () => {
            throw new SyncAdapterError({
              category: "oversize",
              errorCode: "payload_oversize",
              message: "Exceeds 2MiB limit",
            });
          },
        }),
      }),
    });
    expect(resOver.outcome).toBe("failed");
    expect(resOver.errorCode).toBe("payload_oversize");
    await recoverExpiredLeases(syncPool);
  });

  it("executa cleanup seguro via radardev_sync respeitando 30d/24h e preserva hash_slot/sync_slot; busca mantém zero fan-out síncrono", async () => {
    await ensureHashSlots(appPool);
    await ensureSyncSlots(syncPool);

    // Garante que radardev_sync não possui DELETE direto nem leitura de tabelas privadas
    await expect(syncPool.query("SELECT id FROM app.users LIMIT 1")).rejects.toThrow();
    await expect(syncPool.query("DELETE FROM app.sync_runs WHERE false")).rejects.toThrow();

    const cleanupSourceId = await createSyntheticSource({ enabled: false });
    const oldRunRes = await migratorClient.query<{ id: string }>(
      `INSERT INTO app.sync_runs (
         source_id, scope_key, state, finished_at, updated_at
       ) VALUES (
         $1::uuid, 'old-scope', 'succeeded',
         clock_timestamp() - interval '35 days',
         clock_timestamp() - interval '35 days'
       ) RETURNING id`,
      [cleanupSourceId]
    );
    const oldRunId = oldRunRes.rows[0]!.id;

    const recentRunRes = await migratorClient.query<{ id: string }>(
      `INSERT INTO app.sync_runs (
         source_id, scope_key, state, finished_at, updated_at
       ) VALUES (
         $1::uuid, 'recent-scope', 'succeeded',
         clock_timestamp() - interval '5 days',
         clock_timestamp() - interval '5 days'
       ) RETURNING id`,
      [cleanupSourceId]
    );
    const recentRunId = recentRunRes.rows[0]!.id;

    await migratorClient.query(
      `INSERT INTO app.ingest_receipts (
         source_id, run_id, batch_id, nonce_hash, nonce_expires_at,
         created_at, retain_until, payload_hash
       ) VALUES (
         $1::uuid, $2::uuid, 'b-old', $3, clock_timestamp() - interval '1 hour',
         clock_timestamp() - interval '35 days',
         clock_timestamp() - interval '5 days',
         $4
       )`,
      [cleanupSourceId, oldRunId, "e".repeat(64), "f".repeat(64)]
    );

    const oldBucketHash = hashRateLimitKey("cleanup_test", randomUUID(), "secret");
    await migratorClient.query(
      `INSERT INTO app.rate_limit_buckets (
         bucket_type, key_hash, window_start, count, expires_at
       ) VALUES (
         'cleanup_test', $1,
         clock_timestamp() - interval '30 hours',
         1,
         clock_timestamp() - interval '25 hours'
       )`,
      [oldBucketHash]
    );

    const cleanupResult = await runSyncRetentionCleanup(syncPool);
    expect(cleanupResult.deletedReceipts).toBeGreaterThanOrEqual(1);
    expect(cleanupResult.deletedRuns).toBeGreaterThanOrEqual(1);
    expect(cleanupResult.deletedBuckets).toBeGreaterThanOrEqual(1);

    // Run recente (< 30d) e ambos slots reservados (hash_slot e sync_slot) devem permanecer intactos!
    const recentCheck = await migratorClient.query(
      "SELECT id FROM app.sync_runs WHERE id = $1::uuid",
      [recentRunId]
    );
    expect(recentCheck.rowCount).toBe(1);

    const slotsRes = await migratorClient.query<{ bucket_type: string }>(
      `SELECT bucket_type
       FROM app.rate_limit_buckets
       WHERE (bucket_type = $1 AND window_start = $2::timestamptz AND key_hash = ANY($3::char(64)[]))
          OR (bucket_type = $4 AND window_start = $5::timestamptz AND key_hash = ANY($6::char(64)[]))`,
      [
        HASH_SLOT_BUCKET_TYPE,
        HASH_SLOT_WINDOW_START,
        [...HASH_SLOT_KEY_HASHES],
        SYNC_SLOT_BUCKET_TYPE,
        SYNC_SLOT_WINDOW_START,
        [...SYNC_SLOT_KEY_HASHES],
      ]
    );
    expect(slotsRes.rows).toHaveLength(4);

    // Busca com fonte vencida e syncPool indisponível retorna 200 sem fan-out síncrono
    const userSearch = await createSessionWithCsrf("search-sync");
    const brokenSyncPool = new Pool({
      connectionString: "postgres://invalid:invalid@127.0.0.1:1/nonexistent",
      connectionTimeoutMillis: 250,
    });
    try {
      const searchRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request("http://localhost:3000/api/v1/jobs?limit=5", {
            headers: {
              cookie: userSearch.cookieHeader,
            },
          }),
          {
            pool: appPool,
            syncPool: brokenSyncPool,
            env: testEnv,
          }
        )
      );
      expect(searchRes.status).toBe(200);
    } finally {
      await brokenSyncPool.end().catch(() => undefined);
    }
  });

  it(
    "CTO07-01 Cenário 1: 101 itens terminais com vaga existente no índice 101 falham como oversize por 2 rodadas sem truncar nem causar tombstone",
    async () => {
      const buildDraft = (extId: string, urlSuffix: string, title: string) => ({
        externalId: extId,
        canonicalUrl: `https://example.invalid/jobs/cto07-${urlSuffix}`,
        title,
        company: "RadarDev Integrity Co",
        descriptionText: `Descrição válida para ${title}.`,
        stackTags: ["typescript"],
        contractType: "clt" as const,
        workMode: "remote" as const,
        seniority: "junior" as const,
        country: "BR",
        location: "Remoto",
        eligibleCountries: ["BR"],
        salaryMin: null,
        salaryMax: null,
        currency: null,
        salaryPeriod: "unknown" as const,
        publishedAt: new Date("2026-12-01T12:00:00.000Z"),
        expiresAt: null,
        contentHash: "",
      });

      const key1 = `cto07-over-${randomUUID().slice(0, 8)}`;
      const src1 = await createSyntheticSource({ key: key1, enabled: true });

      const { runId: baseRun } = await enqueueSourceRunIdempotent(syncPool, src1, "default");
      const baseLease = await claimNextRunnableSyncLease(syncPool, { runId: baseRun });
      const baseRes = await executeClaimedBatch(syncPool, baseLease!, {
        deadlineMs: Date.now() + 15_000,
        adapterRegistry: createTestAdapterRegistry({
          [key1]: createFakeSourceAdapter({
            fetchBatch: async () => ({
              items: [buildDraft("ext-101", `${key1}-ext-101`, "Vaga Indice 101")],
              nextCursor: null,
              hasMore: false,
              scopeAuthoritative: true,
            }),
          }),
        }),
      });
      expect(baseRes.outcome).toBe("succeeded");
      const baseTs = (
        await migratorClient.query<{ last_success_at: Date }>(
          "SELECT last_success_at FROM app.job_sources WHERE id = $1::uuid",
          [src1]
        )
      ).rows[0]!.last_success_at;

      const items101 = [
        ...Array.from({ length: 100 }, (_, i) =>
          buildDraft(`ext-fill-${i + 1}`, `${key1}-fill-${i + 1}`, `Vaga Extra ${i + 1}`)
        ),
        buildDraft("ext-101", `${key1}-ext-101`, "Vaga Indice 101"),
      ];
      expect(items101).toHaveLength(101);

      for (let round = 1; round <= 2; round += 1) {
        const { runId } = await enqueueSourceRunIdempotent(syncPool, src1, "default");
        const lease = await claimNextRunnableSyncLease(syncPool, { runId });
        const batchRes = await executeClaimedBatch(syncPool, lease!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: createTestAdapterRegistry({
            [key1]: createFakeSourceAdapter({
              fetchBatch: async () => ({
                items: items101,
                nextCursor: null,
                hasMore: false,
                scopeAuthoritative: true,
              }),
            }),
          }),
        });
        expect(batchRes.outcome).toBe("failed");
        expect(batchRes.errorCode).toBe("payload_oversize");
      }

      const check = await migratorClient.query<{
        missed_scans: number;
        active: boolean;
        job_active: boolean;
        last_success_at: Date;
      }>(
        `SELECT l.missed_scans, l.active, j.is_active AS job_active, s.last_success_at
         FROM app.job_source_listings l
         JOIN app.jobs j ON j.id = l.job_id
         JOIN app.job_sources s ON s.id = l.source_id
         WHERE l.source_id = $1::uuid AND l.external_id = 'ext-101'`,
        [src1]
      );
      expect(check.rows[0]?.missed_scans).toBe(0);
      expect(check.rows[0]?.active).toBe(true);
      expect(check.rows[0]?.job_active).toBe(true);
      expect(check.rows[0]?.last_success_at.getTime()).toBe(baseTs.getTime());

      // Garante que nenhum dos 100 itens excedentes foi persistido parcialmente
      const partialListings = await migratorClient.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM app.job_source_listings
         WHERE source_id = $1::uuid AND external_id <> 'ext-101'`,
        [src1]
      );
      expect(Number(partialListings.rows[0]?.total ?? 0)).toBe(0);
    },
    45_000
  );

  it(
    "CTO07-01 Cenários 2 e 3: hasMore sem cursor (malformed_contract) e draft rejeitado (partial) não geram tombstone nem atualização de frescura por 2 rodadas",
    async () => {
      const buildDraft = (extId: string, urlSuffix: string, title: string) => ({
        externalId: extId,
        canonicalUrl: `https://example.invalid/jobs/cto07-${urlSuffix}`,
        title,
        company: "RadarDev Integrity Co",
        descriptionText: `Descrição válida para ${title}.`,
        stackTags: ["typescript"],
        contractType: "clt" as const,
        workMode: "remote" as const,
        seniority: "junior" as const,
        country: "BR",
        location: "Remoto",
        eligibleCountries: ["BR"],
        salaryMin: null,
        salaryMax: null,
        currency: null,
        salaryPeriod: "unknown" as const,
        publishedAt: new Date("2026-12-01T12:00:00.000Z"),
        expiresAt: null,
        contentHash: "",
      });

      const seedBaseline = async (sourceId: string, key: string, extId: string, title: string) => {
        const { runId } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
        const lease = await claimNextRunnableSyncLease(syncPool, { runId });
        const res = await executeClaimedBatch(syncPool, lease!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: createTestAdapterRegistry({
            [key]: createFakeSourceAdapter({
              fetchBatch: async () => ({
                items: [buildDraft(extId, `${key}-${extId}`, title)],
                nextCursor: null,
                hasMore: false,
                scopeAuthoritative: true,
              }),
            }),
          }),
        });
        expect(res.outcome).toBe("succeeded");
        return (
          await migratorClient.query<{ last_success_at: Date }>(
            "SELECT last_success_at FROM app.job_sources WHERE id = $1::uuid",
            [sourceId]
          )
        ).rows[0]!.last_success_at;
      };

      // Cenário 2: hasMore=true com nextCursor=null
      const key2 = `cto07-cur-${randomUUID().slice(0, 8)}`;
      const src2 = await createSyntheticSource({ key: key2, enabled: true });
      const baseTs2 = await seedBaseline(src2, key2, "ext-base-2", "Vaga Cursor Quebrado");

      for (let round = 1; round <= 2; round += 1) {
        const { runId } = await enqueueSourceRunIdempotent(syncPool, src2, "default");
        const lease = await claimNextRunnableSyncLease(syncPool, { runId });
        const batchRes = await executeClaimedBatch(syncPool, lease!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: createTestAdapterRegistry({
            [key2]: createFakeSourceAdapter({
              fetchBatch: async () => ({
                items: [buildDraft("ext-new-2", `${key2}-ext-new-2`, "Vaga Não Gravada")],
                nextCursor: null,
                hasMore: true,
                scopeAuthoritative: true,
              }),
            }),
          }),
        });
        expect(batchRes.outcome).toBe("failed");
        expect(batchRes.errorCode).toBe("malformed_contract");
      }

      const check2 = await migratorClient.query<{
        missed_scans: number;
        active: boolean;
        job_active: boolean;
        last_success_at: Date;
      }>(
        `SELECT l.missed_scans, l.active, j.is_active AS job_active, s.last_success_at
         FROM app.job_source_listings l
         JOIN app.jobs j ON j.id = l.job_id
         JOIN app.job_sources s ON s.id = l.source_id
         WHERE l.source_id = $1::uuid AND l.external_id = 'ext-base-2'`,
        [src2]
      );
      expect(check2.rows[0]?.missed_scans).toBe(0);
      expect(check2.rows[0]?.active).toBe(true);
      expect(check2.rows[0]?.job_active).toBe(true);
      expect(check2.rows[0]?.last_success_at.getTime()).toBe(baseTs2.getTime());

      const partialMalformed = await migratorClient.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM app.job_source_listings
         WHERE source_id = $1::uuid AND external_id = 'ext-new-2'`,
        [src2]
      );
      expect(Number(partialMalformed.rows[0]?.total ?? 0)).toBe(0);

      // Cenário 3: item existente devolvido porém rejeitado na validação de draft
      const key3 = `cto07-rej-${randomUUID().slice(0, 8)}`;
      const src3 = await createSyntheticSource({ key: key3, enabled: true });
      const baseTs3 = await seedBaseline(src3, key3, "ext-base-3", "Vaga Draft Rejeitado");

      for (let round = 1; round <= 2; round += 1) {
        const { runId } = await enqueueSourceRunIdempotent(syncPool, src3, "default");
        const lease = await claimNextRunnableSyncLease(syncPool, { runId });
        const batchRes = await executeClaimedBatch(syncPool, lease!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: createTestAdapterRegistry({
            [key3]: createFakeSourceAdapter({
              fetchBatch: async () => ({
                items: [
                  {
                    ...buildDraft("ext-base-3", `${key3}-ext-base-3`, "Vaga Draft Rejeitado"),
                    canonicalUrl: "http://insecure.invalid/job/3",
                  },
                ],
                nextCursor: null,
                hasMore: false,
                scopeAuthoritative: true,
              }),
            }),
          }),
        });
        expect(batchRes.outcome).toBe("partial");
        const runRow = await migratorClient.query<{
          state: string;
          rejected_count: number;
        }>("SELECT state, rejected_count FROM app.sync_runs WHERE id = $1::uuid", [
          runId,
        ]);
        expect(runRow.rows[0]).toEqual({ state: "partial", rejected_count: 1 });
      }

      const check3 = await migratorClient.query<{
        missed_scans: number;
        active: boolean;
        job_active: boolean;
        last_success_at: Date;
      }>(
        `SELECT l.missed_scans, l.active, j.is_active AS job_active, s.last_success_at
         FROM app.job_source_listings l
         JOIN app.jobs j ON j.id = l.job_id
         JOIN app.job_sources s ON s.id = l.source_id
         WHERE l.source_id = $1::uuid AND l.external_id = 'ext-base-3'`,
        [src3]
      );
      expect(check3.rows[0]?.missed_scans).toBe(0);
      expect(check3.rows[0]?.active).toBe(true);
      expect(check3.rows[0]?.job_active).toBe(true);
      expect(check3.rows[0]?.last_success_at.getTime()).toBe(baseTs3.getTime());
    },
    45_000
  );

  it(
    "CTO07-01 Cenário 4: rejeição na página 1 impede succeeded/tombstone mesmo quando página 2 terminal volta limpa e autoritativa",
    async () => {
      const buildDraft = (extId: string, urlSuffix: string, title: string) => ({
        externalId: extId,
        canonicalUrl: `https://example.invalid/jobs/cto07-${urlSuffix}`,
        title,
        company: "RadarDev Integrity Co",
        descriptionText: `Descrição válida para ${title}.`,
        stackTags: ["typescript"],
        contractType: "clt" as const,
        workMode: "remote" as const,
        seniority: "junior" as const,
        country: "BR",
        location: "Remoto",
        eligibleCountries: ["BR"],
        salaryMin: null,
        salaryMax: null,
        currency: null,
        salaryPeriod: "unknown" as const,
        publishedAt: new Date("2026-12-01T12:00:00.000Z"),
        expiresAt: null,
        contentHash: "",
      });

      const key4 = `cto07-pag-${randomUUID().slice(0, 8)}`;
      const src4 = await createSyntheticSource({ key: key4, enabled: true });

      const { runId: baseRun } = await enqueueSourceRunIdempotent(syncPool, src4, "default");
      const baseLease = await claimNextRunnableSyncLease(syncPool, { runId: baseRun });
      const baseRes = await executeClaimedBatch(syncPool, baseLease!, {
        deadlineMs: Date.now() + 15_000,
        adapterRegistry: createTestAdapterRegistry({
          [key4]: createFakeSourceAdapter({
            fetchBatch: async () => ({
              items: [buildDraft("ext-absent-4", `${key4}-absent`, "Vaga Ausente Pag 1 Rejeitada")],
              nextCursor: null,
              hasMore: false,
              scopeAuthoritative: true,
            }),
          }),
        }),
      });
      expect(baseRes.outcome).toBe("succeeded");
      const baseTs4 = (
        await migratorClient.query<{ last_success_at: Date }>(
          "SELECT last_success_at FROM app.job_sources WHERE id = $1::uuid",
          [src4]
        )
      ).rows[0]!.last_success_at;

      const registry4 = createTestAdapterRegistry({
        [key4]: createFakeSourceAdapter({
          fetchBatch: async ({ cursor }) => {
            if (!cursor) {
              return {
                items: [
                  buildDraft("ext-p1", `${key4}-p1`, "Vaga P1"),
                  {
                    ...buildDraft("ext-bad-p1", `${key4}-bad`, "Vaga Rejeitada P1"),
                    canonicalUrl: "https://127.0.0.1/ssrf-bad",
                  },
                ],
                nextCursor: { page: 2 },
                hasMore: true,
                scopeAuthoritative: false,
              };
            }
            return {
              items: [buildDraft("ext-p2", `${key4}-p2`, "Vaga P2")],
              nextCursor: null,
              hasMore: false,
              scopeAuthoritative: true,
            };
          },
        }),
      });

      for (let round = 1; round <= 2; round += 1) {
        const { runId } = await enqueueSourceRunIdempotent(syncPool, src4, "default");
        const leaseP1 = await claimNextRunnableSyncLease(syncPool, { runId });
        const resP1 = await executeClaimedBatch(syncPool, leaseP1!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: registry4,
        });
        expect(resP1.outcome).toBe("continued");

        const leaseP2 = await claimNextRunnableSyncLease(syncPool, { runId });
        const resP2 = await executeClaimedBatch(syncPool, leaseP2!, {
          deadlineMs: Date.now() + 15_000,
          adapterRegistry: registry4,
        });
        expect(resP2.outcome).toBe("partial");

        const runRow = await migratorClient.query<{
          state: string;
          rejected_count: number;
        }>("SELECT state, rejected_count FROM app.sync_runs WHERE id = $1::uuid", [
          runId,
        ]);
        expect(runRow.rows[0]).toEqual({ state: "partial", rejected_count: 1 });
      }

      const check4 = await migratorClient.query<{
        missed_scans: number;
        active: boolean;
        job_active: boolean;
        last_success_at: Date;
      }>(
        `SELECT l.missed_scans, l.active, j.is_active AS job_active, s.last_success_at
         FROM app.job_source_listings l
         JOIN app.jobs j ON j.id = l.job_id
         JOIN app.job_sources s ON s.id = l.source_id
         WHERE l.source_id = $1::uuid AND l.external_id = 'ext-absent-4'`,
        [src4]
      );
      expect(check4.rows[0]?.missed_scans).toBe(0);
      expect(check4.rows[0]?.active).toBe(true);
      expect(check4.rows[0]?.job_active).toBe(true);
      expect(check4.rows[0]?.last_success_at.getTime()).toBe(baseTs4.getTime());
    },
    45_000
  );

  it("ativação automática é idempotente, nunca religa fonte desligada após sync_runs e nunca toca fontes fora da allowlist", async () => {
    const suffix = randomUUID().slice(0, 8);
    const newKey = `allow-new-${suffix}`;
    const existingNoHistoryKey = `allow-nohist-${suffix}`;
    const untouchedKey = `untouched-gh-${suffix}`;

    const existingNoHistoryId = await createSyntheticSource({
      key: existingNoHistoryKey,
      enabled: false,
    });
    const untouchedId = await createSyntheticSource({
      key: untouchedKey,
      enabled: false,
    });

    const testAllowlist: AllowlistedSourceSeed[] = [
      {
        key: newKey,
        tenant: "",
        scopeKey: "default",
        adapterType: "http_json",
        trustedHosts: ["example.invalid"],
        ttlSeconds: 7200,
        budget: { userCooldownSeconds: 60 },
      },
      {
        key: existingNoHistoryKey,
        tenant: "",
        scopeKey: "default",
        adapterType: "http_json",
        trustedHosts: ["example.invalid"],
        ttlSeconds: 7200,
        budget: { userCooldownSeconds: 60 },
      },
    ];

    try {
      // 1ª execução: insere newKey habilitada e habilita existingNoHistoryKey (sem histórico)
      const first = await ensureAllowlistedSourcesInDb(syncPool, testAllowlist);
      expect(first).toEqual({ inserted: 1, enabled: 1 });

      const newRowRes = await migratorClient.query<{ id: string; enabled: boolean }>(
        "SELECT id, enabled FROM app.job_sources WHERE key = $1 AND tenant = '' AND scope_key = 'default'",
        [newKey]
      );
      expect(newRowRes.rows[0]?.enabled).toBe(true);
      const newSourceId = newRowRes.rows[0]!.id;
      createdSourceIds.push(newSourceId);

      const existingRowRes = await migratorClient.query<{ enabled: boolean }>(
        "SELECT enabled FROM app.job_sources WHERE id = $1::uuid",
        [existingNoHistoryId]
      );
      expect(existingRowRes.rows[0]?.enabled).toBe(true);

      // Fonte fora da allowlist continua intacta (enabled = false)
      const untouchedRes = await migratorClient.query<{ enabled: boolean }>(
        "SELECT enabled FROM app.job_sources WHERE id = $1::uuid",
        [untouchedId]
      );
      expect(untouchedRes.rows[0]?.enabled).toBe(false);

      // Simula histórico em sync_runs e posterior desligamento manual/sistema
      await enqueueSourceRunIdempotent(syncPool, existingNoHistoryId, "default");
      await migratorClient.query(
        "UPDATE app.job_sources SET enabled = false WHERE id = $1::uuid",
        [existingNoHistoryId]
      );

      // 2ª execução: idempotente e NÃO religa a fonte desligada que já possui sync_runs
      const second = await ensureAllowlistedSourcesInDb(syncPool, testAllowlist);
      expect(second).toEqual({ inserted: 0, enabled: 0 });

      const afterSecondRes = await migratorClient.query<{ enabled: boolean }>(
        "SELECT enabled FROM app.job_sources WHERE id = $1::uuid",
        [existingNoHistoryId]
      );
      expect(afterSecondRes.rows[0]?.enabled).toBe(false);
    } finally {
      // Garantir limpeza mesmo se falhar antes de push
      await migratorClient.query(
        "DELETE FROM app.sync_runs WHERE source_id IN (SELECT id FROM app.job_sources WHERE key = ANY($1::text[]))",
        [[newKey, existingNoHistoryKey, untouchedKey]]
      );
      await migratorClient.query(
        "DELETE FROM app.job_sources WHERE key = ANY($1::text[])",
        [[newKey, existingNoHistoryKey, untouchedKey]]
      );
    }
  });

  it("não religa fonte desligada sem last_success_at após cleanup_sync_retention apagar sync_runs", async () => {
    const suffix = randomUUID().slice(0, 8);
    const retentionKey = `allow-ret-${suffix}`;
    const sourceId = await createSyntheticSource({
      key: retentionKey,
      enabled: false,
    });

    const testAllowlist: AllowlistedSourceSeed[] = [
      {
        key: retentionKey,
        tenant: "",
        scopeKey: "default",
        adapterType: "http_json",
        trustedHosts: ["example.invalid"],
        ttlSeconds: 7200,
        budget: { userCooldownSeconds: 60 },
      },
    ];

    try {
      const first = await ensureAllowlistedSourcesInDb(syncPool, testAllowlist);
      expect(first).toEqual({ inserted: 0, enabled: 1 });

      // Simula run antigo finalizado sem sucesso (last_success_at continua NULL),
      // desligamento manual e limpeza de retenção apagando sync_runs.
      await migratorClient.query(
        `INSERT INTO app.sync_runs (source_id, scope_key, state, finished_at)
         VALUES ($1::uuid, 'default', 'failed', clock_timestamp() - interval '40 days')`,
        [sourceId]
      );
      await migratorClient.query(
        "UPDATE app.job_sources SET enabled = false WHERE id = $1::uuid",
        [sourceId]
      );

      await runSyncRetentionCleanup(syncPool);

      const remainingRuns = await migratorClient.query<{ count: string }>(
        "SELECT COUNT(*)::text AS count FROM app.sync_runs WHERE source_id = $1::uuid",
        [sourceId]
      );
      expect(Number(remainingRuns.rows[0]?.count ?? 0)).toBe(0);

      // Mesmo sem sync_runs e com last_success_at IS NULL, não pode religar.
      const afterRetention = await ensureAllowlistedSourcesInDb(syncPool, testAllowlist);
      expect(afterRetention).toEqual({ inserted: 0, enabled: 0 });

      const sourceRes = await migratorClient.query<{ enabled: boolean }>(
        "SELECT enabled FROM app.job_sources WHERE id = $1::uuid",
        [sourceId]
      );
      expect(sourceRes.rows[0]?.enabled).toBe(false);
    } finally {
      await migratorClient.query(
        "DELETE FROM app.sync_runs WHERE source_id = $1::uuid",
        [sourceId]
      );
      await migratorClient.query(
        "DELETE FROM app.job_sources WHERE id = $1::uuid",
        [sourceId]
      );
    }
  });

  it("evita starvation quando fontes multi-página retornam hasMore: true e não fecha vagas em lote parcial", async () => {
    const suffix = randomUUID().slice(0, 8);
    const slowAKey = `starve-slow-a-${suffix}`;
    const slowBKey = `starve-slow-b-${suffix}`;
    const fastCKey = `starve-fast-c-${suffix}`;

    const slowAId = await createSyntheticSource({
      key: slowAKey,
      enabled: true,
    });
    const slowBId = await createSyntheticSource({
      key: slowBKey,
      enabled: true,
    });
    const fastCId = await createSyntheticSource({
      key: fastCKey,
      enabled: true,
      lastSuccessAtSql: "clock_timestamp() - interval '1 day'",
    });

    // Vaga pré-existente em slowA que não aparecerá no lote parcial
    const seededUrl = `https://example.invalid/jobs/seeded-${suffix}`;
    const seededJobRes = await migratorClient.query<{ id: string }>(
      `INSERT INTO app.jobs (
         primary_source_id, canonical_url, title, description_text, is_active, content_hash
       ) VALUES (
         $1::uuid, $2, 'Vaga Prévia SlowA', 'Descrição prévia', true, 'seed-hash'
       ) RETURNING id`,
      [slowAId, seededUrl]
    );
    const seededJobId = seededJobRes.rows[0]!.id;
    await migratorClient.query(
      `INSERT INTO app.job_source_listings (
         job_id, source_id, external_id, canonical_url, application_url,
         attribution_text, attribution_url, link_rel_policy, active, missed_scans
       ) VALUES (
         $1::uuid, $2::uuid, 'ext-seeded', $3, $3,
         'SlowA', 'https://example.invalid', 'noopener_noreferrer', true, 0
       )`,
      [seededJobId, slowAId, seededUrl]
    );

    const makeDraft = (key: string, page: number) => ({
      externalId: `${key}-p${page}`,
      canonicalUrl: `https://example.invalid/jobs/${key}-${page}`,
      title: `Vaga ${key} p${page}`,
      company: "Acme Sync",
      descriptionText: `Descrição ${key} p${page}`,
      stackTags: ["typescript"],
      contractType: "clt" as const,
      workMode: "remote" as const,
      seniority: "junior" as const,
      country: "BR",
      location: "Remoto",
      eligibleCountries: ["BR"],
      salaryMin: "6000.00",
      salaryMax: "9000.00",
      currency: "BRL",
      salaryPeriod: "month" as const,
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
      expiresAt: null,
      contentHash: "",
    });

    const registry = createTestAdapterRegistry({
      [slowAKey]: createFakeSourceAdapter({
        fetchBatch: async ({ cursor }) => {
          const page = typeof cursor?.page === "number" ? cursor.page : 1;
          return {
            items: [makeDraft(slowAKey, page)],
            nextCursor: page < 4 ? { page: page + 1 } : null,
            hasMore: page < 4,
            scopeAuthoritative: false,
          };
        },
      }),
      [slowBKey]: createFakeSourceAdapter({
        fetchBatch: async ({ cursor }) => {
          const page = typeof cursor?.page === "number" ? cursor.page : 1;
          return {
            items: [makeDraft(slowBKey, page)],
            nextCursor: page < 4 ? { page: page + 1 } : null,
            hasMore: page < 4,
            scopeAuthoritative: false,
          };
        },
      }),
      [fastCKey]: createFakeSourceAdapter({
        fetchBatch: async () => ({
          items: [makeDraft(fastCKey, 1)],
          nextCursor: null,
          hasMore: false,
          scopeAuthoritative: true,
        }),
      }),
    });

    try {
      await enqueueSourceRunIdempotent(syncPool, slowAId, "default");
      await enqueueSourceRunIdempotent(syncPool, slowBId, "default");
      await enqueueSourceRunIdempotent(syncPool, fastCId, "default");

      // 3 claims iniciais: todas as 3 fontes devem receber vez antes de qualquer 2º lote
      const firstRoundKeys: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const lease = await claimNextRunnableSyncLease(syncPool);
        expect(lease).not.toBeNull();
        firstRoundKeys.push(lease!.run.sourceKey);
        const summary = await executeClaimedBatch(syncPool, lease!, {
          adapterRegistry: registry,
          deadlineMs: Date.now() + 15_000,
        });
        expect(["continued", "succeeded"]).toContain(summary.outcome);
      }
      expect(new Set(firstRoundKeys)).toEqual(new Set([slowAKey, slowBKey, fastCKey]));

      // Lote parcial de slowA não pode fechar/expirar vaga não vista
      const listingCheck = await migratorClient.query<{
        active: boolean;
        missed_scans: number;
      }>(
        "SELECT active, missed_scans FROM app.job_source_listings WHERE job_id = $1::uuid AND source_id = $2::uuid",
        [seededJobId, slowAId]
      );
      expect(listingCheck.rows[0]).toEqual({ active: true, missed_scans: 0 });

      // Novo ciclo diário: fastC tem last_success_at preenchido e novo run (attempt_count = 0),
      // enquanto slowA/slowB seguem com last_success_at = NULL e attempt_count = 1.
      await enqueueSourceRunIdempotent(syncPool, fastCId, "default");
      const nextLease = await claimNextRunnableSyncLease(syncPool);
      expect(nextLease).not.toBeNull();
      expect(nextLease!.run.sourceKey).toBe(fastCKey);
      await executeClaimedBatch(syncPool, nextLease!, {
        adapterRegistry: registry,
        deadlineMs: Date.now() + 15_000,
      });
    } finally {
      await migratorClient.query(
        "DELETE FROM app.ingest_receipts WHERE source_id = ANY($1::uuid[])",
        [[slowAId, slowBId, fastCId]]
      );
      await migratorClient.query(
        "DELETE FROM app.job_source_listings WHERE source_id = ANY($1::uuid[])",
        [[slowAId, slowBId, fastCId]]
      );
      await migratorClient.query(
        "DELETE FROM app.jobs WHERE primary_source_id = ANY($1::uuid[])",
        [[slowAId, slowBId, fastCId]]
      );
      await migratorClient.query(
        "DELETE FROM app.sync_runs WHERE source_id = ANY($1::uuid[])",
        [[slowAId, slowBId, fastCId]]
      );
      await migratorClient.query(
        "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
        [[slowAId, slowBId, fastCId]]
      );
    }
  });
});
