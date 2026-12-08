import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { closeDbPools } from "@/db/client";
import { assertSafeTestTarget } from "@/db/guard";
import { backfillHistoricalJobStackTags } from "@/db/repositories/jobs-backfill";
import { withAuthRoute } from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";
import { handleRegisterRequest } from "@/services/auth/register";
import { handleGetCsrfRequest } from "@/services/auth/session";
import type { JobSearchResponseDto } from "@/services/jobs/dto";
import { handleSearchJobsRequest } from "@/services/jobs/search";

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
  cookieHeader: string;
}> {
  const clientIp = makeTestIp();
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  const password = "Senha!Forte#Backfill2026";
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
  const sessionToken = extractSetCookies(loginRes).get("portal_session")!;
  return { cookieHeader: `portal_session=${sessionToken}` };
}

async function insertLegacyJob(input: {
  sourceId: string;
  slug: string;
  title: string;
  stackTags: string[];
}): Promise<string> {
  const jobId = randomUUID();
  createdJobIds.push(jobId);
  const canonicalUrl = `https://boards.greenhouse.io/backfill-test/${input.slug}-${jobId}`;

  await migratorClient.query(
    `INSERT INTO app.jobs (
       id, primary_source_id, canonical_url, title, company, description_text,
       stack_tags, contract_type, work_mode, seniority, country, location,
       eligible_countries, published_at, is_active, content_hash
     ) VALUES (
       $1::uuid, $2::uuid, $3, $4, 'Backfill Co', 'Legacy job description',
       $5::text[], 'clt', 'remote', 'mid', 'BR', 'Remoto',
       ARRAY['BR']::text[], now(), true, $6
     )`,
    [
      jobId,
      input.sourceId,
      canonicalUrl,
      input.title,
      input.stackTags,
      createHash("sha256").update(canonicalUrl).digest("hex"),
    ]
  );

  await migratorClient.query(
    `INSERT INTO app.job_source_listings (
       job_id, source_id, external_id, canonical_url, application_url,
       attribution_text, attribution_url, link_rel_policy, active
     ) VALUES (
       $1::uuid, $2::uuid, $3, $4, $4,
       'Greenhouse', 'https://boards.greenhouse.io', 'noopener_noreferrer', true
     )`,
    [jobId, input.sourceId, `${input.slug}-${jobId}`, canonicalUrl]
  );

  return jobId;
}

beforeAll(async () => {
  const testDb = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migratorDb = assertSafeTestTarget(
    process.env,
    "TEST_DATABASE_MIGRATION_URL"
  );

  testEnv = {
    ...process.env,
    APP_ENV: "test",
    APP_ORIGIN: "http://localhost:3000",
    DATABASE_URL: testDb.url,
    AUTH_SESSION_SECRET:
      process.env.AUTH_SESSION_SECRET ??
      "test-session-secret-with-at-least-32-chars",
    CURSOR_SIGNING_SECRET:
      process.env.CURSOR_SIGNING_SECRET ??
      "test-cursor-secret-with-at-least-32-chars",
  };

  appPool = new Pool({
    connectionString: testDb.url,
    max: 6,
    connectionTimeoutMillis: 5000,
  });
  migratorClient = new Client({
    connectionString: migratorDb.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");
});

afterAll(async () => {
  if (createdJobIds.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.job_source_listings WHERE job_id = ANY($1::uuid[])",
      [createdJobIds]
    );
    await migratorClient.query(
      "DELETE FROM app.jobs WHERE id = ANY($1::uuid[])",
      [createdJobIds]
    );
  }
  if (createdSourceIds.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
      [createdSourceIds]
    );
  }
  if (createdEmails.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails]
    );
  }
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
  await closeDbPools();
  await appPool?.end();
  await migratorClient?.end();
});

describe("backfill idempotente de stack_tags históricas e DTO", () => {
  it("normaliza DTO na leitura, executa backfill em lotes reiniciável e idempotente sem apagar desconhecidas", async () => {
    const user = await createAuthenticatedUser("backfill-stack");
    const sourceId = randomUUID();
    const sourceKey = `backfill_${randomUUID().slice(0, 7)}`;
    createdSourceIds.push(sourceId);

    await migratorClient.query(
      `INSERT INTO app.job_sources (
         id, key, tenant, scope_key, adapter_type, trusted_hosts,
         enabled, ttl_seconds, permission_status, last_success_at
       ) VALUES (
         $1::uuid, $2, '', $3, 'http_json', ARRAY['boards.greenhouse.io'],
         true, 7200, 'owner_approved', now()
       )`,
      [sourceId, sourceKey, randomUUID()]
    );

    const jobA = await insertLegacyJob({
      sourceId,
      slug: "legacy-a",
      title: "Fullstack Legacy A",
      stackTags: ["ReactJS", "react", "ts", "C#", "Drizzle", "Full-time", "C++"],
    });
    const jobB = await insertLegacyJob({
      sourceId,
      slug: "legacy-b",
      title: "Backend Legacy B",
      stackTags: ["Node.js", "node", "Go Lang", "golang", "SQL Server", "ETL"],
    });

    // 1. Antes do backfill: DTO já entrega canonicalizado/deduplicado e filtro encontra aliases
    const preRes = await withAuthRoute(() =>
      handleSearchJobsRequest(
        new Request(
          `http://localhost:3000/api/v1/jobs?source=${sourceKey}&stack=ts`,
          { headers: { cookie: user.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(preRes.status).toBe(200);
    const preJson = (await preRes.json()) as JobSearchResponseDto;
    expect(preJson.items.map((item) => item.id)).toEqual([jobA]);
    expect(preJson.items[0]?.stackTags).toEqual([
      "react",
      "typescript",
      "csharp",
      "Drizzle",
      "Full-time",
      "C++",
    ]);

    // 2. Dry-run não altera o banco
    const dryRun = await backfillHistoricalJobStackTags(migratorClient, {
      batchSize: 1,
      dryRun: true,
    });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.updated).toBeGreaterThanOrEqual(2);

    const beforeApply = await migratorClient.query<{ stack_tags: string[] }>(
      "SELECT stack_tags FROM app.jobs WHERE id = $1::uuid",
      [jobA]
    );
    expect(beforeApply.rows[0]?.stack_tags).toEqual([
      "ReactJS",
      "react",
      "ts",
      "C#",
      "Drizzle",
      "Full-time",
      "C++",
    ]);

    // 3. Execução em lotes com maxBatches=1 e retomada por afterId até concluir
    let afterId: string | null = null;
    let totalUpdated = 0;
    let guard = 0;
    do {
      const step = await backfillHistoricalJobStackTags(migratorClient, {
        batchSize: 1,
        maxBatches: 1,
        afterId,
      });
      totalUpdated += step.updated;
      afterId = step.lastProcessedId;
      guard += 1;
      if (!step.hasMore) break;
    } while (guard < 10_000);
    expect(totalUpdated).toBeGreaterThanOrEqual(2);

    const afterApply = await migratorClient.query<{
      id: string;
      stack_tags: string[];
    }>(
      "SELECT id::text AS id, stack_tags FROM app.jobs WHERE id = ANY($1::uuid[])",
      [[jobA, jobB]]
    );
    const byId = new Map(afterApply.rows.map((r) => [r.id, r.stack_tags]));
    expect(byId.get(jobA)).toEqual([
      "react",
      "typescript",
      "csharp",
      "Drizzle",
      "Full-time",
      "C++",
    ]);
    expect(byId.get(jobB)).toEqual(["nodejs", "go", "sqlserver", "ETL"]);

    // 4. Segunda execução (idempotência): nenhuma linha alterada
    const secondRun = await backfillHistoricalJobStackTags(migratorClient, {
      batchSize: 100,
    });
    expect(secondRun.updated).toBe(0);
  });
});
