import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, Pool } from "pg";
import { closeDbPools, getAppPool } from "@/db/client";
import { assertSafeTestTarget } from "@/db/guard";
import { withAuthRoute } from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";
import { handleRegisterRequest } from "@/services/auth/register";
import { handleGetCsrfRequest } from "@/services/auth/session";
import { handleGetJobDetailRequest } from "@/services/jobs/detail";
import { handlePatchJobStatusRequest } from "@/services/jobs/actions";
import type {
  JobDetailResponseDto,
  JobSearchResponseDto,
} from "@/services/jobs/dto";
import { handleSearchJobsRequest } from "@/services/jobs/search";
import { listEligibleStackFacets } from "@/db/repositories/jobs";
import { withAuthenticatedTransaction } from "@/services/auth/dal";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

const createdEmails: string[] = [];
const createdJobIds: string[] = [];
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

async function createAuthenticatedUser(prefix: string): Promise<{
  email: string;
  cookieHeader: string;
  csrfToken: string;
}> {
  const clientIp = makeTestIp();
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  const password = "Senha!Forte#BuscaJobs2026";
  createdEmails.push(email);

  const csrfRes = await withAuthRoute(() =>
    handleGetCsrfRequest(new Request("http://localhost:3000/api/v1/auth/csrf"), {
      pool: appPool,
      env: testEnv,
      clientIp,
    })
  );
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  const anonCsrf = extractSetCookies(csrfRes).get("portal_csrf")!;

  const regRes = await withAuthRoute(() =>
    handleRegisterRequest(
      new Request("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
          cookie: `portal_csrf=${anonCsrf}`,
        },
        body: JSON.stringify({
          name: `Tester ${prefix}`,
          email,
          password,
        }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  expect(regRes.status).toBe(202);

  const loginRes = await withAuthRoute(() =>
    handleLoginRequest(
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": csrfToken,
          cookie: `portal_csrf=${anonCsrf}`,
        },
        body: JSON.stringify({ email, password }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  expect(loginRes.status).toBe(200);
  const cookies = extractSetCookies(loginRes);
  const sessionCookie = cookies.get("portal_session")!;
  const authCsrfRes = await withAuthRoute(() =>
    handleGetCsrfRequest(
      new Request("http://localhost:3000/api/v1/auth/csrf", {
        headers: { cookie: `portal_session=${sessionCookie}` },
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  const { csrfToken: sessionCsrfToken } = (await authCsrfRes.json()) as { csrfToken: string };
  const csrfCookie = extractSetCookies(authCsrfRes).get("portal_csrf")!;
  return {
    email,
    cookieHeader: `portal_session=${sessionCookie}; portal_csrf=${csrfCookie}`,
    csrfToken: sessionCsrfToken,
  };
}

async function insertTestSource(input: {
  key: string;
  scopeKey: string;
  enabled?: boolean;
  ttlSeconds?: number;
  lastSuccessAt?: Date | null;
  lockUntil?: Date | null;
}): Promise<string> {
  const id = randomUUID();
  createdSourceIds.push(id);
  await migratorClient.query(
    `
    INSERT INTO app.job_sources (
      id, key, tenant, scope_key, adapter_type, trusted_hosts,
      enabled, ttl_seconds, permission_status, last_success_at, lock_until
    )
    VALUES ($1, $2, '', $3, 'http_json', ARRAY['boards.greenhouse.io'], $4, $5, 'owner_approved', $6, $7)
    `,
    [
      id,
      input.key,
      input.scopeKey,
      input.enabled ?? true,
      input.ttlSeconds ?? 7200,
      input.lastSuccessAt ?? new Date(),
      input.lockUntil ?? null,
    ]
  );
  return id;
}

async function insertTestJob(input: {
  sourceId: string;
  slug: string;
  title: string;
  company?: string | null;
  descriptionText: string;
  stackTags: string[];
  contractType?: string;
  workMode?: string;
  seniority?: string;
  country?: string | null;
  location?: string | null;
  eligibleCountries?: string[];
  salaryMin?: string | null;
  salaryMax?: string | null;
  currency?: string | null;
  salaryPeriod?: string;
  publishedAt?: Date | null;
  expiresAt?: Date | null;
  isActive?: boolean;
  canonicalUrl?: string;
  applicationUrl?: string | null;
  linkRelPolicy?: string;
}): Promise<string> {
  const id = randomUUID();
  createdJobIds.push(id);
  const canonicalUrl =
    input.canonicalUrl ?? `https://boards.greenhouse.io/qa06/jobs/${input.slug}-${id}`;
  const contentHash = createHash("sha256").update(canonicalUrl).digest("hex");

  await migratorClient.query(
    `
    INSERT INTO app.jobs (
      id, primary_source_id, canonical_url, title, company, description_text,
      stack_tags, contract_type, work_mode, seniority, country, location,
      eligible_countries, salary_min, salary_max, currency, salary_period,
      published_at, expires_at, is_active, content_hash
    )
    VALUES (
      $1, $2, $3, $4, $5, $6,
      $7::text[], $8::app.contract_type, $9::app.work_mode, $10::app.seniority_level,
      $11, $12, $13::text[], $14, $15, $16, $17::app.salary_period,
      $18, $19, $20, $21
    )
    `,
    [
      id,
      input.sourceId,
      canonicalUrl,
      input.title,
      input.company ?? "QA06 Synthetic Co",
      input.descriptionText,
      input.stackTags,
      input.contractType ?? "clt",
      input.workMode ?? "remote",
      input.seniority ?? "senior",
      input.country ?? "BR",
      input.location ?? "São Paulo, BR",
      input.eligibleCountries ?? ["BR"],
      input.salaryMin ?? null,
      input.salaryMax ?? null,
      input.currency ?? null,
      input.salaryPeriod ?? "unknown",
      input.publishedAt === undefined ? new Date() : input.publishedAt,
      input.expiresAt ?? null,
      input.isActive ?? true,
      contentHash,
    ]
  );

  await migratorClient.query(
    `
    INSERT INTO app.job_source_listings (
      job_id, source_id, external_id, canonical_url, application_url,
      attribution_text, attribution_url, link_rel_policy, active
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
    `,
    [
      id,
      input.sourceId,
      `${input.slug}-${id}`,
      canonicalUrl,
      input.applicationUrl === undefined ? canonicalUrl : input.applicationUrl,
      "Fonte QA06",
      "https://boards.greenhouse.io/qa06",
      input.linkRelPolicy ?? "noopener_noreferrer",
    ]
  );

  return id;
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appPool = new Pool({
    connectionString: appTarget.url,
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
    APP_ENV: "test",
    APP_ORIGIN: "http://localhost:3000",
    DATABASE_URL: appTarget.url,
  };
});

afterEach(async () => {
  if (createdEmails.length > 0) {
    const emails = createdEmails.splice(0, createdEmails.length);
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [emails]
    );
  }

  if (createdJobIds.length > 0) {
    const jobIds = createdJobIds.splice(0, createdJobIds.length);
    await migratorClient.query(
      "DELETE FROM app.job_source_listings WHERE job_id = ANY($1::uuid[])",
      [jobIds]
    );
    await migratorClient.query("DELETE FROM app.jobs WHERE id = ANY($1::uuid[])", [
      jobIds,
    ]);
  }

  if (createdSourceIds.length > 0) {
    const srcIds = createdSourceIds.splice(0, createdSourceIds.length);
    await migratorClient.query(
      "DELETE FROM app.job_source_listings WHERE source_id = ANY($1::uuid[])",
      [srcIds]
    );
    await migratorClient.query(
      "DELETE FROM app.jobs WHERE primary_source_id = ANY($1::uuid[])",
      [srcIds]
    );
    await migratorClient.query(
      "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
      [srcIds]
    );
  }
});

afterAll(async () => {
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
  await closeDbPools();
  await appPool?.end();
  await migratorClient?.end();
});

describe("QA06: busca full-text, filtros, paginação por cursor e freshness", () => {
  it("agrega facets acima de 50 mil no Postgres sem transferir as linhas vaga/tag", async () => {
    const user = await createAuthenticatedUser("facets-large");
    const sourceKey = `facet_${randomUUID().slice(0, 7)}`;
    const sourceId = await insertTestSource({
      key: sourceKey,
      scopeKey: randomUUID(),
      lastSuccessAt: new Date(),
    });
    const jobCount = 50_001;

    await migratorClient.query(
      `
      INSERT INTO app.jobs (
        id, primary_source_id, canonical_url, title, description_text,
        stack_tags, content_hash
      )
      SELECT
        md5('facet-benchmark-' || n)::uuid,
        $1::uuid,
        'https://boards.greenhouse.io/facets/' || n,
        'React Engineer ' || n,
        'Synthetic benchmark role',
        ARRAY['ReactJS', 'react', 'C++', 'Go to']::text[],
        md5('facet-benchmark-content-' || n)
      FROM generate_series(1, $2::integer) AS sample(n)
      `,
      [sourceId, jobCount]
    );
    await migratorClient.query(
      `
      INSERT INTO app.job_source_listings (
        job_id, source_id, external_id, canonical_url, attribution_text,
        attribution_url, link_rel_policy, active
      )
      SELECT
        id, $1::uuid, 'facet-benchmark-' || row_number() OVER (ORDER BY id),
        canonical_url, 'Synthetic benchmark', 'https://boards.greenhouse.io/facets',
        'noopener_noreferrer', true
      FROM app.jobs
      WHERE primary_source_id = $1::uuid
      `,
      [sourceId]
    );

    const asOfExact = new Date().toISOString();
    const searchRequest = new Request(
      `http://localhost:3000/api/v1/jobs?source=${sourceKey}&limit=1`,
      { headers: { cookie: user.cookieHeader } }
    );
    const benchmark = await withAuthenticatedTransaction(
      searchRequest,
      async (tx, context) => {
        const baselineHeapBefore = process.memoryUsage().heapUsed;
        const baselineStarted = performance.now();
        const baseline = await tx.execute<{ job_id: string; tag: string }>(sql`
          SELECT j.id::text AS job_id, tags.tag
          FROM app.jobs j
          CROSS JOIN LATERAL unnest(j.stack_tags) AS tags(tag)
          WHERE j.is_active = true
            AND (j.expires_at IS NULL OR j.expires_at > ${asOfExact}::timestamptz)
            AND j.first_seen_at <= ${asOfExact}::timestamptz
            AND j.updated_at <= ${asOfExact}::timestamptz
            AND EXISTS (
              SELECT 1 FROM app.job_source_listings ls
              WHERE ls.job_id = j.id AND ls.active = true AND ls.source_id = ${sourceId}::uuid
            )
            AND NOT EXISTS (
              SELECT 1 FROM app.user_job_actions uja
              WHERE uja.job_id = j.id AND uja.user_id = ${context.userId}::uuid
                AND uja.removed_at IS NULL
                AND uja.application_status NOT IN ('none'::app.application_status, 'opened'::app.application_status)
            )
        `);
        const baselineMs = performance.now() - baselineStarted;
        const baselineHeapDelta = process.memoryUsage().heapUsed - baselineHeapBefore;
        expect(baseline.rows).toHaveLength(jobCount * 4);

        const aggregateHeapBefore = process.memoryUsage().heapUsed;
        const aggregateStarted = performance.now();
        const facets = await listEligibleStackFacets(tx, {
          asOfExact,
          eligibleSourceIds: [sourceId],
          userId: context.userId,
        });
        const aggregateMs = performance.now() - aggregateStarted;
        const aggregateHeapDelta = process.memoryUsage().heapUsed - aggregateHeapBefore;

        return {
          baselineRows: baseline.rows.length,
          baselineMs,
          baselineHeapDelta,
          aggregateRows: facets.length,
          aggregateMs,
          aggregateHeapDelta,
          facets,
        };
      },
      { pool: appPool, env: testEnv }
    );

    const response = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(`http://localhost:3000/api/v1/jobs?source=${sourceKey}&limit=1`, {
          headers: { cookie: user.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    const payload = (await response.json()) as JobSearchResponseDto;

    expect(response.status).toBe(200);
    expect(payload.stackFacets).toEqual([
      { value: "react", label: "React", count: jobCount },
    ]);
    expect(benchmark.facets).toEqual([{ value: "react", count: String(jobCount) }]);
    expect(benchmark.aggregateRows).toBe(1);
    console.info(
      JSON.stringify({
        benchmark: "stack-facets-50001",
        legacyRowsTransferred: benchmark.baselineRows,
        aggregatedRowsReturned: benchmark.aggregateRows,
        legacyQueryMs: Math.round(benchmark.baselineMs),
        aggregatedQueryMs: Math.round(benchmark.aggregateMs),
        legacyHeapDeltaBytes: benchmark.baselineHeapDelta,
        aggregatedHeapDeltaBytes: benchmark.aggregateHeapDelta,
        jobsCounted: jobCount,
      })
    );
  }, 120_000);

  it("gera facetas de tecnologias elegíveis e oculta apenas candidaturas enviadas por esse usuário", async () => {
    const userA = await createAuthenticatedUser("stack-applied-a");
    const userB = await createAuthenticatedUser("stack-applied-b");
    const sourceKey = `stack_${randomUUID().slice(0, 7)}`;
    const sourceId = await insertTestSource({
      key: sourceKey,
      scopeKey: randomUUID(),
    });
    const appliedJob = await insertTestJob({
      sourceId,
      slug: "react-applied",
      title: "ReactJS Engineer applied filter",
      descriptionText: "React role with untrusted non-technology tags.",
      stackTags: ["ReactJS", "react", "full-time"],
      publishedAt: new Date(Date.now() - 60_000),
    });
    const openJob = await insertTestJob({
      sourceId,
      slug: "react-open",
      title: "React Engineer open filter",
      descriptionText: "React role still open.",
      stackTags: ["react", "PostgreSQL"],
      publishedAt: new Date(Date.now() - 120_000),
    });
    const updateStatus = (user: typeof userA, jobId: string, status: "applied" | "none") =>
      withAuthRoute(() =>
        handlePatchJobStatusRequest(
          new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/status`, {
            method: "PATCH",
            headers: {
              origin: "http://localhost:3000",
              "content-type": "application/json",
              "x-csrf-token": user.csrfToken,
              cookie: user.cookieHeader,
            },
            body: JSON.stringify({ status }),
          }),
          jobId,
          { pool: appPool, env: testEnv }
        )
      );

    expect((await updateStatus(userA, appliedJob, "applied")).status).toBe(200);

    const search = async (cookieHeader: string, limit = 1) => {
      const params = new URLSearchParams({
        limit: String(limit),
        source: sourceKey,
      });
      return withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(`http://localhost:3000/api/v1/jobs?${params}`, {
            headers: { cookie: cookieHeader },
          }),
          { pool: appPool, env: testEnv }
        )
      );
    };

    const userAPage = await search(userA.cookieHeader);
    expect(userAPage.status).toBe(200);
    const userAPayload = (await userAPage.json()) as JobSearchResponseDto;
    expect(userAPayload.items.map((job) => job.id)).toEqual([openJob]);
    expect(userAPayload.hasMore).toBe(false);
    expect(userAPayload.stackFacets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value: "react", label: "React", count: 1 }),
        expect.objectContaining({ value: "postgresql", count: 1 }),
      ])
    );
    expect(userAPayload.stackFacets?.some((facet) => facet.value === "full-time")).toBe(false);

    const userBPage = await search(userB.cookieHeader);
    const userBPayload = (await userBPage.json()) as JobSearchResponseDto;
    expect(userBPayload.items).toHaveLength(1);
    expect(userBPayload.hasMore).toBe(true);
    expect(userBPayload.stackFacets?.find((facet) => facet.value === "react")?.count).toBe(2);

    expect((await updateStatus(userA, appliedJob, "none")).status).toBe(200);
    const restoredPage = await search(userA.cookieHeader);
    const restoredPayload = (await restoredPage.json()) as JobSearchResponseDto;
    expect(restoredPayload.items.map((job) => job.id)).toContain(appliedJob);
    expect(restoredPayload.hasMore).toBe(true);
    expect(restoredPayload.stackFacets?.find((facet) => facet.value === "react")?.count).toBe(2);
  });

  it("omite stackFacets na paginação com cursor e mantém filtro de stack com variantes legadas", async () => {
    const user = await createAuthenticatedUser("stack-cursor");
    const sourceKey = `stack_cur_${randomUUID().slice(0, 6)}`;
    const sourceId = await insertTestSource({
      key: sourceKey,
      scopeKey: randomUUID(),
    });
    const newerJob = await insertTestJob({
      sourceId,
      slug: "react-cursor-1",
      title: "ReactJS Senior",
      descriptionText: "ReactJS role",
      stackTags: ["ReactJS"],
      publishedAt: new Date(Date.now() - 30_000),
    });
    const olderJob = await insertTestJob({
      sourceId,
      slug: "react-cursor-2",
      title: "React Pleno",
      descriptionText: "React role",
      stackTags: ["react"],
      publishedAt: new Date(Date.now() - 60_000),
    });

    const page1Res = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${sourceKey}&stack=react&limit=1`,
          { headers: { cookie: user.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as JobSearchResponseDto;
    expect(page1.items.map((job) => job.id)).toEqual([newerJob]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    expect(page1.stackFacets).toEqual([
      { value: "react", label: "React", count: 2 },
    ]);

    const page2Res = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${sourceKey}&stack=react&limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
          { headers: { cookie: user.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as JobSearchResponseDto;
    expect(page2.items.map((job) => job.id)).toEqual([olderJob]);
    expect(page2.hasMore).toBe(false);
    expect(page2.stackFacets).toBeUndefined();
  });

  it("executa busca PT/EN, distingue C# de .NET, respeita AND/OR, unknown, salário e zero HTTP externo", async () => {
    const user = await createAuthenticatedUser("search-main");
    const tagScope = `qa06_${randomUUID().slice(0, 8)}`;
    const freshSrcKey = `qa_fresh_${randomUUID().slice(0, 6)}`;
    const secondFreshSrcKey = `qa_alt_${randomUUID().slice(0, 6)}`;
    const staleSrcKey = `qa_stale_${randomUUID().slice(0, 6)}`;
    const disabledSrcKey = `qa_disabled_${randomUUID().slice(0, 6)}`;

    const freshSrcId = await insertTestSource({
      key: freshSrcKey,
      scopeKey: tagScope,
      lastSuccessAt: new Date(Date.now() - 10 * 60 * 1000),
    });
    const secondFreshSrcId = await insertTestSource({
      key: secondFreshSrcKey,
      scopeKey: tagScope,
      lastSuccessAt: new Date(Date.now() - 30 * 60 * 1000),
    });
    const staleSrcId = await insertTestSource({
      key: staleSrcKey,
      scopeKey: tagScope,
      lastSuccessAt: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000),
    });
    const disabledSrcId = await insertTestSource({
      key: disabledSrcKey,
      scopeKey: tagScope,
      enabled: false,
      lastSuccessAt: new Date(Date.now() - 10 * 60 * 1000),
    });

    const jobCsharp = await insertTestJob({
      sourceId: freshSrcId,
      slug: "csharp-only",
      title: `Engenheiro Backend ${tagScope} Sistemas Distribuídos`,
      descriptionText: "Experiência sólida com arquitetura orientada a eventos em C# e mensageria.",
      stackTags: ["C#", "PostgreSQL"],
      contractType: "clt",
      workMode: "remote",
      seniority: "senior",
      salaryMin: "14000.00",
      salaryMax: "18000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: new Date("2026-12-01T12:00:00.000Z"),
      applicationUrl: "https://apply.company.io/jobs/primary-app",
    });

    // Multi-listing for jobCsharp across secondFreshSrcId + staleSrcId: must NEVER duplicate!
    await migratorClient.query(
      `
      INSERT INTO app.job_source_listings (
        job_id, source_id, external_id, canonical_url, application_url, active
      )
      VALUES
        ($1, $2, $3, $4, $4, true),
        ($1, $5, $6, $7, $7, true)
      `,
      [
        jobCsharp,
        secondFreshSrcId,
        `dup-alt-${jobCsharp}`,
        `https://apply.company.io/jobs/${jobCsharp}`,
        staleSrcId,
        `dup-stale-${jobCsharp}`,
        `https://stale.example.com/jobs/${jobCsharp}`,
      ]
    );

    const jobDotnet = await insertTestJob({
      sourceId: freshSrcId,
      slug: "dotnet-only",
      title: `Platform API Developer ${tagScope}`,
      descriptionText: "Building resilient cloud APIs and background workers with .NET microservices.",
      stackTags: [".NET", "Docker"],
      contractType: "pj",
      workMode: "hybrid",
      seniority: "mid",
      salaryMin: "9000.00",
      salaryMax: "12000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: new Date("2026-12-01T11:00:00.000Z"),
    });

    const jobUnknownNoDate = await insertTestJob({
      sourceId: freshSrcId,
      slug: "unknown-nodate",
      title: `Generic C Software Net Consultant ${tagScope}`,
      descriptionText: "Low level C language and net utilities, not C# nor .NET.",
      stackTags: ["C", "Linux"],
      contractType: "unknown",
      workMode: "unknown",
      seniority: "unknown",
      publishedAt: null,
    });

    const jobUsdHour = await insertTestJob({
      sourceId: freshSrcId,
      slug: "usd-hour",
      title: `Go Specialist ${tagScope}`,
      descriptionText: "High concurrency systems in Go with hourly USD rate.",
      stackTags: ["Go", "Kubernetes"],
      contractType: "freelance",
      workMode: "remote",
      seniority: "lead",
      country: "US",
      eligibleCountries: ["US", "BR"],
      salaryMin: "85.00",
      salaryMax: "110.00",
      currency: "USD",
      salaryPeriod: "hour",
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
    });

    const jobOnlyStale = await insertTestJob({
      sourceId: staleSrcId,
      slug: "stale-hidden",
      title: `Stale Source Role ${tagScope}`,
      descriptionText: "Should be hidden from search because only active listing source is >7 days stale.",
      stackTags: ["Python"],
      isActive: true,
      publishedAt: new Date("2026-12-01T13:00:00.000Z"),
    });

    const jobOnlyDisabled = await insertTestJob({
      sourceId: disabledSrcId,
      slug: "disabled-hidden",
      title: `Disabled Source Role ${tagScope}`,
      descriptionText: "Should be hidden from search while its source is disabled.",
      stackTags: ["Python"],
      isActive: true,
      publishedAt: new Date("2026-12-01T14:00:00.000Z"),
    });

    const jobRecoveredBySecondary = await insertTestJob({
      sourceId: disabledSrcId,
      slug: "secondary-keeps-visible",
      title: `Secondary Source ${tagScope}`,
      descriptionText: "Visible only through its active secondary source listing.",
      stackTags: ["TypeScript"],
      contractType: "pj",
      publishedAt: null,
      applicationUrl: "https://disabled.example/jobs/primary-apply",
    });
    await migratorClient.query(
      `INSERT INTO app.job_source_listings (
         job_id, source_id, external_id, canonical_url, application_url,
         attribution_text, attribution_url, link_rel_policy, active
       ) VALUES ($1, $2, $3, $4, $5, 'Fonte secundária QA', $4, 'noopener_noreferrer', true)`,
      [
        jobRecoveredBySecondary,
        freshSrcId,
        `secondary-${jobRecoveredBySecondary}`,
        `https://boards.greenhouse.io/qa06/jobs/${jobRecoveredBySecondary}-secondary`,
        "https://apply.active.example/jobs/secondary",
      ]
    );

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    try {
      // 1. q=C# -> matches jobCsharp ONLY, not jobDotnet nor "Generic C Software"
      const csharpRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?q=${encodeURIComponent(`C# ${tagScope}`)}`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      expect(csharpRes.status).toBe(200);
      expect(csharpRes.headers.get("cache-control")).toBe("private, no-store");
      const csharpBody = (await csharpRes.json()) as JobSearchResponseDto;
      expect(csharpBody.items.map((j) => j.id)).toEqual([jobCsharp]);
      // Notice multiple listings produced only 1 item and prioritized valid applicationUrl
      expect(csharpBody.items[0]?.externalHost).toBe("apply.company.io");

      const secondaryRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(`http://localhost:3000/api/v1/jobs?q=${encodeURIComponent(tagScope + " Secondary Source")}`, {
            headers: { cookie: user.cookieHeader },
          }),
          { pool: appPool, env: testEnv }
        )
      );
      const secondaryBody = (await secondaryRes.json()) as JobSearchResponseDto;
      const secondaryItem = secondaryBody.items.find((job) => job.id === jobRecoveredBySecondary);
      expect(secondaryItem?.source.id).toBe(freshSrcId);
      expect(secondaryItem?.source.key).toBe(freshSrcKey);
      expect(secondaryItem?.externalHost).toBe("apply.active.example");

      const secondaryDetailRes = await withAuthRoute(() =>
        handleGetJobDetailRequest(
          new Request(`http://localhost:3000/api/v1/jobs/${jobRecoveredBySecondary}`, {
            headers: { cookie: user.cookieHeader },
          }),
          jobRecoveredBySecondary,
          { pool: appPool, env: testEnv }
        )
      );
      const secondaryDetail = (await secondaryDetailRes.json()) as JobDetailResponseDto;
      expect(secondaryDetail.job.source.id).toBe(freshSrcId);
      expect(secondaryDetail.job.externalUrl).toBe("https://apply.active.example/jobs/secondary");

      // 2. q=.NET -> matches jobDotnet ONLY
      const dotnetRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?q=${encodeURIComponent(`.NET ${tagScope}`)}`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const dotnetBody = (await dotnetRes.json()) as JobSearchResponseDto;
      expect(dotnetBody.items.map((j) => j.id)).toEqual([jobDotnet]);

      // 3. OR within stack (stack=csharp&stack=dotnet) & source filter & stale exclusion
      const stackOrRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?stack=csharp&stack=dotnet&source=${freshSrcKey}&source=${staleSrcKey}`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const stackOrBody = (await stackOrRes.json()) as JobSearchResponseDto;
      expect(stackOrBody.items.map((j) => j.id)).toEqual([jobCsharp, jobDotnet]);

      // Stale job is hidden from search, even though source matches!
      const allSrcRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(`http://localhost:3000/api/v1/jobs?source=${staleSrcKey}&source=${freshSrcKey}`, {
            headers: { cookie: user.cookieHeader },
          }),
          { pool: appPool, env: testEnv }
        )
      );
      const allSrcBody = (await allSrcRes.json()) as JobSearchResponseDto;
      expect(allSrcBody.items.some((j) => j.id === jobOnlyStale)).toBe(false);
      expect(allSrcBody.items.some((j) => j.id === jobOnlyDisabled)).toBe(false);
      // Stale job CAN still be viewed by direct ID
      const staleDetailRes = await withAuthRoute(() =>
        handleGetJobDetailRequest(
          new Request(`http://localhost:3000/api/v1/jobs/${jobOnlyStale}`, {
            headers: { cookie: user.cookieHeader },
          }),
          jobOnlyStale,
          { pool: appPool, env: testEnv }
        )
      );
      expect(staleDetailRes.status).toBe(200);
      const staleDetail = (await staleDetailRes.json()) as JobDetailResponseDto;
      expect(staleDetail.job.id).toBe(jobOnlyStale);

      // 4. Unknown does NOT leak when contract=clt is specified; unknown matches ONLY if requested
      const cltOnlyRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?source=${freshSrcKey}&contract=clt`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const cltBody = (await cltOnlyRes.json()) as JobSearchResponseDto;
      expect(cltBody.items.map((j) => j.id)).toEqual([jobCsharp]);

      // 5. posted_after excludes published_at IS NULL
      const postedAfterRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?source=${freshSrcKey}&posted_after=2026-12-01T00:00:00.000Z`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const postedAfterBody = (await postedAfterRes.json()) as JobSearchResponseDto;
      expect(postedAfterBody.items.some((j) => j.id === jobUnknownNoDate)).toBe(
        false
      );
      expect(postedAfterBody.items.map((j) => j.id)).toEqual([
        jobCsharp,
        jobDotnet,
        jobUsdHour,
      ]);

      // 6. Currency/period prevents comparing USD/hour against BRL/month
      const brlSortRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?source=${freshSrcKey}&currency=BRL&salary_period=month&salary_min=11000&sort=salary_desc`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const brlSortBody = (await brlSortRes.json()) as JobSearchResponseDto;
      expect(brlSortBody.items.map((j) => j.id)).toEqual([jobCsharp, jobDotnet]);

      // 7. Source freshness reflects stale & fresh & canRequestRefresh=false
      const staleFreshness = brlSortBody.sourceFreshness.find(
        (s) => s.sourceId === staleSrcId
      );
      expect(staleFreshness?.state).toBe("stale");
      expect(staleFreshness?.canRequestRefresh).toBe(false);

      // 8. Prove zero outbound HTTP calls during search
      expect(fetchSpy).not.toHaveBeenCalled();

      // 9. Prove radardev_app cannot access sync_runs
      await expect(
        appPool.query("SELECT id FROM app.sync_runs LIMIT 1")
      ).rejects.toThrow(/permission denied/i);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("pagina sem duplicatas com empate de data/relevância, asOf contra inserção concorrente e isolamento de cursor (400/409)", async () => {
    const userA = await createAuthenticatedUser("page-a");
    const userB = await createAuthenticatedUser("page-b");
    const srcKey = `qa_pg_${randomUUID().slice(0, 6)}`;
    const srcId = await insertTestSource({
      key: srcKey,
      scopeKey: "pagination",
    });

    const tiedDate = new Date("2026-12-01T15:00:00.000Z");
    const id1 = await insertTestJob({
      sourceId: srcId,
      slug: "pg-1",
      title: `TypeScript Backend Platform ${srcKey}`,
      descriptionText: "TypeScript API platform",
      stackTags: ["TypeScript"],
      publishedAt: tiedDate,
    });
    const id2 = await insertTestJob({
      sourceId: srcId,
      slug: "pg-2",
      title: `TypeScript Backend Platform ${srcKey}`,
      descriptionText: "TypeScript API platform",
      stackTags: ["TypeScript"],
      publishedAt: tiedDate,
    });
    const id3 = await insertTestJob({
      sourceId: srcId,
      slug: "pg-3",
      title: `TypeScript Backend Platform ${srcKey}`,
      descriptionText: "TypeScript API platform",
      stackTags: ["TypeScript"],
      publishedAt: null,
    });

    const expectedOrder = [id1, id2].sort((a, b) => b.localeCompare(a));
    expectedOrder.push(id3);

    // Page 1 (relevance sort with tied ranks AND tied published_at!)
    const page1Res = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${srcKey}&q=TypeScript&sort=relevance&limit=2`,
          { headers: { cookie: userA.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as JobSearchResponseDto;
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    expect(page1.items.map((x) => x.id)).toEqual(expectedOrder.slice(0, 2));

    // Concurrent insertion after page1 asOf must NOT shift or appear in page 2!
    await insertTestJob({
      sourceId: srcId,
      slug: "pg-concurrent",
      title: `TypeScript Backend Platform ${srcKey}`,
      descriptionText: "TypeScript API platform inserted concurrently",
      stackTags: ["TypeScript"],
      publishedAt: new Date(Date.now() + 5_000),
    });

    // Wrong user with A's cursor -> 409
    const otherUserRes = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${srcKey}&q=TypeScript&sort=relevance&limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
          { headers: { cookie: userB.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(otherUserRes.status).toBe(409);

    // Tampered cursor -> 400
    const tamperedRes = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${srcKey}&q=TypeScript&sort=relevance&limit=2&cursor=${encodeURIComponent(`${page1.nextCursor!}x`)}`,
          { headers: { cookie: userA.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(tamperedRes.status).toBe(400);

    // Page 2 for User A returns exact remaining item (null publishedAt last), zero duplicates
    const page2Res = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${srcKey}&q=TypeScript&sort=relevance&limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
          { headers: { cookie: userA.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as JobSearchResponseDto;
    expect(page2.hasMore).toBe(false);
    expect(page2.nextCursor).toBeNull();
    expect(page2.items.map((x) => x.id)).toEqual([expectedOrder[2]]);
  });

  it("valida query/cursor/cookie antes de tocar o banco e atende 20 clientes simultâneos via getAppPool sem 503", async () => {
    const user = await createAuthenticatedUser("conc-20");

    // Pre-warm role verification once on real production appPool config (max=20)
    const prodPool = getAppPool(testEnv);
    expect(prodPool.options.max).toBe(20);

    const warmRes = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request("http://localhost:3000/api/v1/jobs?limit=5", {
          headers: { cookie: user.cookieHeader },
        }),
        { pool: prodPool, env: testEnv }
      )
    );
    expect(warmRes.status).toBe(200);

    // Proves missing cookie, invalid query & tampered cursor fail BEFORE checking out a DB connection
    const connectSpy = vi.spyOn(prodPool, "connect");
    const querySpy = vi.spyOn(prodPool, "query");
    try {
      const noCookieRes = await withAuthRoute(() =>
        handleSearchJobsRequest(new Request("http://localhost:3000/api/v1/jobs"), {
          pool: prodPool,
          env: testEnv,
        })
      );
      expect(noCookieRes.status).toBe(401);

      const badQueryRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request("http://localhost:3000/api/v1/jobs?unknown=1", {
            headers: { cookie: user.cookieHeader },
          }),
          { pool: prodPool, env: testEnv }
        )
      );
      expect(badQueryRes.status).toBe(400);

      const badCursorRes = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            "http://localhost:3000/api/v1/jobs?cursor=tampered.signature",
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: prodPool, env: testEnv }
        )
      );
      expect(badCursorRes.status).toBe(400);

      expect(connectSpy).not.toHaveBeenCalled();
      expect(querySpy).not.toHaveBeenCalled();
    } finally {
      connectSpy.mockRestore();
      querySpy.mockRestore();
    }

    // Fire 20 simultaneous search requests against real getAppPool (max: 20)
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        withAuthRoute(() =>
          handleSearchJobsRequest(
            new Request(
              `http://localhost:3000/api/v1/jobs?q=Backend&sort=relevance&limit=${(i % 5) + 5}`,
              { headers: { cookie: user.cookieHeader } }
            ),
            { pool: prodPool, env: testEnv }
          )
        )
      )
    );

    const statuses = responses.map((r) => r.status);
    expect(statuses).toEqual(Array(20).fill(200));
  });

  it("atravessa todas as páginas sem omissões/duplicatas com timestamps de microssegundos no mesmo ms (newest, relevance, salary_desc)", async () => {
    const user = await createAuthenticatedUser("micros-search");
    const srcKey = `qa_us_${randomUUID().slice(0, 6)}`;
    const srcId = await insertTestSource({
      key: srcKey,
      scopeKey: "micros",
    });

    const commonTitle = `Engenharia Sistemas Microssegundos ${srcKey}`;
    const commonDesc = `Arquitetura distribuída determinística para ${srcKey}`;

    const id900a = await insertTestJob({
      sourceId: srcId,
      slug: "us-900-a",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: "15000.00",
      salaryMax: "18000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: null,
    });
    const id900b = await insertTestJob({
      sourceId: srcId,
      slug: "us-900-b",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: "15000.00",
      salaryMax: "18000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: null,
    });
    const id456a = await insertTestJob({
      sourceId: srcId,
      slug: "us-456-a",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: "15000.00",
      salaryMax: "18000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: null,
    });
    const id456b = await insertTestJob({
      sourceId: srcId,
      slug: "us-456-b",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: "15000.00",
      salaryMax: "18000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: null,
    });
    const id100 = await insertTestJob({
      sourceId: srcId,
      slug: "us-100",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: "12000.00",
      salaryMax: "14000.00",
      currency: "BRL",
      salaryPeriod: "month",
      publishedAt: null,
    });
    const idNull = await insertTestJob({
      sourceId: srcId,
      slug: "us-null",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: "unknown",
      publishedAt: null,
    });

    // Grava frações de 6 dígitos diretamente no PostgreSQL (sem truncar via JS Date)
    await migratorClient.query(
      `UPDATE app.jobs SET published_at = '2026-12-02T05:00:00.123900Z'::timestamptz WHERE id = ANY($1::uuid[])`,
      [[id900a, id900b]]
    );
    await migratorClient.query(
      `UPDATE app.jobs SET published_at = '2026-12-02T05:00:00.123456Z'::timestamptz WHERE id = ANY($1::uuid[])`,
      [[id456a, id456b]]
    );
    await migratorClient.query(
      `UPDATE app.jobs SET published_at = '2026-12-02T05:00:00.123100Z'::timestamptz WHERE id = $1::uuid`,
      [id100]
    );

    const expectedOrder = [
      ...[id900a, id900b].sort((a, b) => b.localeCompare(a)),
      ...[id456a, id456b].sort((a, b) => b.localeCompare(a)),
      id100,
      idNull,
    ];

    async function collectAllPages(querySuffix: string): Promise<string[]> {
      const seen: string[] = [];
      let cursor: string | null = null;
      let firstAsOf: string | null = null;

      do {
        const cursorParam = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
        const res = await withAuthRoute(() =>
          handleSearchJobsRequest(
            new Request(
              `http://localhost:3000/api/v1/jobs?source=${srcKey}${querySuffix}${cursorParam}`,
              { headers: { cookie: user.cookieHeader } }
            ),
            { pool: appPool, env: testEnv }
          )
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as JobSearchResponseDto;
        expect(body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
        if (!firstAsOf) {
          firstAsOf = body.asOf;
        } else {
          expect(body.asOf).toBe(firstAsOf);
        }
        seen.push(...body.items.map((x) => x.id));
        cursor = body.nextCursor;
        if (!body.hasMore) {
          expect(cursor).toBeNull();
        }
      } while (cursor);

      return seen;
    }

    for (const limit of [1, 2]) {
      const newestIds = await collectAllPages(`&sort=newest&limit=${limit}`);
      expect(newestIds).toEqual(expectedOrder);

      const relevanceIds = await collectAllPages(
        `&q=${encodeURIComponent(srcKey)}&sort=relevance&limit=${limit}`
      );
      expect(relevanceIds).toEqual(expectedOrder);

      const salaryIds = await collectAllPages(
        `&currency=BRL&salary_period=month&sort=salary_desc&limit=${limit}`
      );
      // With currency=BRL&salary_period=month filter active, the 5 BRL jobs match in exact order
      expect(salaryIds).toEqual(expectedOrder.slice(0, 5));
    }

    // Inserção concorrente com asOf + 100 microssegundos não pode vazar para página 2
    const p1Res = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${srcKey}&sort=newest&limit=2`,
          { headers: { cookie: user.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    const p1 = (await p1Res.json()) as JobSearchResponseDto;
    const lateId = await insertTestJob({
      sourceId: srcId,
      slug: "us-late-100us",
      title: commonTitle,
      descriptionText: commonDesc,
      stackTags: ["TypeScript"],
      publishedAt: new Date("2026-12-02T05:00:00.123Z"),
    });
    await migratorClient.query(
      `UPDATE app.jobs
       SET published_at = '2026-12-02T05:00:00.123500Z'::timestamptz,
           first_seen_at = ($1::timestamptz + interval '100 microseconds'),
           updated_at = ($1::timestamptz + interval '100 microseconds')
       WHERE id = $2::uuid`,
      [p1.asOf, lateId]
    );

    const remaining: string[] = [...p1.items.map((x) => x.id)];
    let cur = p1.nextCursor;
    while (cur) {
      const r = await withAuthRoute(() =>
        handleSearchJobsRequest(
          new Request(
            `http://localhost:3000/api/v1/jobs?source=${srcKey}&sort=newest&limit=2&cursor=${encodeURIComponent(cur!)}`,
            { headers: { cookie: user.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const b = (await r.json()) as JobSearchResponseDto;
      remaining.push(...b.items.map((x) => x.id));
      cur = b.nextCursor;
    }
    expect(remaining).toEqual(expectedOrder);
    expect(remaining).not.toContain(lateId);
  }, 60_000);
});
