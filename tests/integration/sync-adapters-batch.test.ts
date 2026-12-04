import { randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import gupy from "../fixtures/sources/gupy.valid.json";
import jobgether from "../fixtures/sources/jobgether.valid.json";
import freehire from "../fixtures/sources/freehire.valid.json";
import githubIssuesBr from "../fixtures/sources/github-issues-br.valid.json";
import remoteok from "../fixtures/sources/remoteok.valid.json";
import himalayas from "../fixtures/sources/himalayas.valid.json";
import jobicy from "../fixtures/sources/jobicy.valid.json";
import { assertSafeTestTarget } from "@/db/guard";
import { enqueueSourceRunIdempotent } from "@/db/repositories/sync-runs";
import * as syncRunRepository from "@/db/repositories/sync-runs";
import { runBoundedAfterRefresh } from "@/services/sync/dispatcher";
import { MAX_JSON_BYTES } from "@/adapters/safe-http";

let owner: Client;
let syncPool: Pool;
const sources: string[] = [];
const fixtures = { gupy, jobgether, freehire, "github-issues-br": githubIssuesBr, remoteok, himalayas, jobicy };

beforeAll(async () => {
  const migration = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");
  const sync = assertSafeTestTarget(process.env, "TEST_SYNC_DATABASE_URL");
  expect(migration.identity.database).toBe("radardev_test");
  expect(sync.identity.database).toBe("radardev_test");
  owner = new Client({ connectionString: migration.url, connectionTimeoutMillis: 5000 });
  await owner.connect(); await owner.query("SET ROLE radardev_owner");
  syncPool = new Pool({ connectionString: sync.url, connectionTimeoutMillis: 5000, max: 4 });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (!sources.length || !owner) return;
  const ids = sources.splice(0);
  await owner.query("DELETE FROM app.ingest_receipts WHERE source_id = ANY($1::uuid[]) OR run_id IN (SELECT id FROM app.sync_runs WHERE source_id = ANY($1::uuid[]))", [ids]);
  await owner.query("DELETE FROM app.sync_runs WHERE source_id = ANY($1::uuid[])", [ids]);
  await owner.query("DELETE FROM app.job_source_listings WHERE source_id = ANY($1::uuid[])", [ids]);
  await owner.query("DELETE FROM app.jobs WHERE primary_source_id = ANY($1::uuid[])", [ids]);
  await owner.query("DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])", [ids]);
});
afterAll(async () => { await syncPool?.end(); await owner?.end(); });

async function source(key: keyof typeof fixtures | "programathor"): Promise<string> {
  const result = await owner.query<{ id: string }>(
    `INSERT INTO app.job_sources (key, tenant, scope_key, adapter_type, trusted_hosts, enabled, ttl_seconds)
     VALUES ($1, $2, 'default', $3, ARRAY['attacker.invalid'], true, 7200) RETURNING id`,
    [key, `qa08-${randomUUID()}`, key === "github-issues-br" ? "github_issues" : key === "programathor" ? "http_html" : "http_json"]
  );
  const id = result.rows[0]!.id; sources.push(id); return id;
}
async function run(sourceId: string, budgetMs = 15000) {
  const { runId } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
  for (let batch = 0; batch < 20; batch++) {
    const result = await runBoundedAfterRefresh(runId, { syncPool, budgetMs, leaseRenewIntervalMs: 30000 });
    if (!result || result.outcome !== "continued") return result;
  }
  throw new Error("Adapter fixture traversal exceeded the bounded batch count.");
}
function intercept(body: unknown) {
  const fetch = vi.fn().mockImplementation(async (url: URL) => {
    expect(["https://portal.gupy.io/api/job-search/jobs", "https://jobgether.com/api/v1/jobs", "https://freehire.me/api/v1/agent/jobs/search", "https://api.github.com/repos/backend-br/vagas/issues", "https://api.github.com/repos/dotnetdevbr/vagas/issues", "https://api.github.com/repos/frontendbr/vagas/issues", "https://remoteok.com/api", "https://himalayas.app/jobs/api", "https://jobicy.com/api/jobs"]).toContain(url.origin + url.pathname);
    return Response.json(url.hostname === "api.github.com" && !url.pathname.includes("/backend-br/") ? [] : body);
  });
  vi.stubGlobal("fetch", fetch); return fetch;
}

describe("QA08 real adapters through dispatcher with zero external network", () => {
  it.each(["gupy", "jobgether", "freehire", "github-issues-br", "remoteok", "himalayas", "jobicy"] as const)("persists %s idempotently and deduplicates provider repeats", async (key) => {
    const id = await source(key);
    const fixture = structuredClone(fixtures[key]);
    // Repeated upstream records are still one canonical job and one listing.
    const body = key === "gupy" ? { ...fixture, data: [gupy.data[0], gupy.data[0]], pagination: { total: 2 } } : key === "himalayas" || key === "jobicy" ? { ...fixture, nextCursor: null, hasMore: false } : fixture;
    const fetch = intercept(body);
    const budgetMs = key === "github-issues-br" ? 45000 : undefined;
    expect(await run(id, budgetMs)).toMatchObject({ outcome: "succeeded", rejectedCount: 0 });
    const before = await owner.query("SELECT j.id, j.content_hash FROM app.jobs j JOIN app.job_source_listings l ON l.job_id=j.id WHERE l.source_id=$1", [id]);
    expect(before.rows).toHaveLength(1);
    expect(await run(id, budgetMs)).toMatchObject({ outcome: "succeeded", insertedCount: 0 });
    const after = await owner.query("SELECT j.id, j.content_hash, l.application_url, l.attribution_text FROM app.jobs j JOIN app.job_source_listings l ON l.job_id=j.id WHERE l.source_id=$1", [id]);
    expect(after.rows).toHaveLength(1); expect(after.rows[0]).toMatchObject(before.rows[0]);
    const attributionLabels: Partial<Record<keyof typeof fixtures, string>> = { "github-issues-br": "github issues br", remoteok: "remote ok", himalayas: "himalayas", jobicy: "jobicy" };
    const attribution = attributionLabels[key] ?? key;
    expect(after.rows[0].attribution_text.toLowerCase()).toBe(attribution);
    if (key === "freehire") expect(after.rows[0].application_url).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(key === "github-issues-br" ? 6 : 2);
  }, 90000);

  it("continues ProgramaThor through the dispatcher without skipping jobs and isolates a NUL record", async () => {
    const id = await source("programathor");
    const listing = `<main><a href="/jobs/1-bad"><h2>Backend ruim</h2></a><a href="/jobs/2-good"><h2>Backend bom</h2></a></main>`;
    const fetch = vi.fn().mockImplementation(async (url: URL) => {
      if (url.pathname === "/jobs-city/remoto") return new Response(listing, { headers: { "content-type": "text/html" } });
      if (url.pathname === "/jobs/1-bad") return new Response(`<main><h1>Backend ruim</h1><article><p>Descrição inválida\u0000</p></article></main>`, { headers: { "content-type": "text/html" } });
      if (url.pathname === "/jobs/2-good") return new Response(`<main><h1>Backend bom</h1><article><p>Descrição válida</p></article></main>`, { headers: { "content-type": "text/html" } });
      throw new Error(`Unexpected ProgramaThor URL: ${url.pathname}`);
    });
    vi.stubGlobal("fetch", fetch);
    const result = await run(id, 45000);
    expect(result).toMatchObject({ outcome: "partial", insertedCount: 1, rejectedCount: 0, errorCode: "partial_rejected_items" });
    expect(fetch).toHaveBeenCalledTimes(4);
    const jobs = await owner.query("SELECT l.external_id FROM app.jobs j JOIN app.job_source_listings l ON l.job_id=j.id WHERE l.source_id=$1", [id]);
    expect(jobs.rows).toEqual([{ external_id: "2" }]);
    const counts = await owner.query("SELECT fetched_count, rejected_count FROM app.sync_runs WHERE source_id=$1", [id]);
    expect(counts.rows[0]).toMatchObject({ fetched_count: 2, rejected_count: 1 });
  }, 90000);

  it("keeps Jobicy listings active when they leave the seven-day feed window", async () => {
    const id = await source("jobicy");
    const fetch = intercept({ ...jobicy, nextCursor: null, hasMore: false });
    expect(await run(id)).toMatchObject({ outcome: "succeeded", rejectedCount: 0 });
    expect(await owner.query("SELECT active FROM app.job_source_listings WHERE source_id=$1", [id])).toMatchObject({ rows: [{ active: true }] });
    intercept({ jobs: [], nextCursor: null, hasMore: false });
    expect(await run(id)).toMatchObject({ outcome: "succeeded", deactivatedJobs: 0 });
    expect(await owner.query("SELECT active FROM app.job_source_listings WHERE source_id=$1", [id])).toMatchObject({ rows: [{ active: true }] });
    expect(fetch).toHaveBeenCalledTimes(1);
  }, 90_000);

  it("finishes Jobgether at its ten-page ceiling without a failure or tombstone", async () => {
    const id = await source("jobgether");
    const fixture = { ...jobgether, pagination: { hasMore: true } };
    const fetch = intercept(fixture);
    expect(await run(id)).toMatchObject({ outcome: "succeeded", rejectedCount: 0, deactivatedJobs: 0 });
    expect(fetch).toHaveBeenCalledTimes(10);
    const before = await owner.query("SELECT active FROM app.job_source_listings WHERE source_id=$1", [id]);
    expect(before.rows).toEqual([{ active: true }]);

    expect(await run(id)).toMatchObject({ outcome: "succeeded", insertedCount: 0, rejectedCount: 0, deactivatedJobs: 0 });
    expect(fetch).toHaveBeenCalledTimes(20);
    const after = await owner.query("SELECT active FROM app.job_source_listings WHERE source_id=$1", [id]);
    expect(after.rows).toEqual([{ active: true }]);
  }, 90000);

  it("invalid records persist good rows as partial without freshness or tombstones", async () => {
    const id = await source("gupy");
    intercept({ ...gupy, data: [gupy.data[0], { ...gupy.data[0], id: null }], pagination: { total: 2 } });
    expect(await run(id)).toMatchObject({ outcome: "partial", insertedCount: 1, rejectedCount: 1, deactivatedJobs: 0 });
    const metadata = await owner.query("SELECT last_success_at FROM app.job_sources WHERE id=$1", [id]);
    expect(metadata.rows[0].last_success_at).toBeNull();
    const counts = await owner.query("SELECT fetched_count,rejected_count FROM app.sync_runs WHERE source_id=$1", [id]);
    expect(counts.rows[0]).toMatchObject({ fetched_count: 2, rejected_count: 1 });
  });

  it("rejects a Freehire NUL record alone and commits its valid sibling", async () => {
    const id = await source("freehire");
    const validRecord = freehire.data[0]!;
    intercept({ ...freehire, data: [validRecord, { ...validRecord, public_slug: "nul-record", external_id: "nul-record", description: "valid text\u0000invalid byte" }], meta: { total: 2 } });
    expect(await run(id)).toMatchObject({ outcome: "partial", insertedCount: 1, rejectedCount: 1 });
    const jobs = await owner.query("SELECT l.external_id FROM app.jobs j JOIN app.job_source_listings l ON l.job_id=j.id WHERE l.source_id=$1", [id]);
    expect(jobs.rows).toEqual([{ external_id: "fh-fixture-1" }]);
    const runState = await owner.query("SELECT state, error_code FROM app.sync_runs WHERE source_id=$1", [id]);
    expect(runState.rows[0]).toMatchObject({ state: "partial", error_code: "partial_rejected_items" });
  });

  it("records commit errors as run failures and increments the source breaker count", async () => {
    const id = await source("freehire");
    intercept(freehire);
    vi.spyOn(syncRunRepository, "commitFencedBatchResultInDb").mockRejectedValueOnce(new Error("simulated non-lease commit error"));
    expect(await run(id)).toMatchObject({ outcome: "failed", errorCode: "upstream_error" });
    const state = await owner.query(
      `SELECT r.state, r.error_code, r.finished_at IS NOT NULL AS finished,
              s.failure_count, s.breaker_state, s.lease_token IS NULL AS lease_released
       FROM app.sync_runs r JOIN app.job_sources s ON s.id=r.source_id WHERE r.source_id=$1`, [id]
    );
    expect(state.rows[0]).toMatchObject({ state: "failed", error_code: "upstream_error", finished: true, failure_count: 1, breaker_state: "closed", lease_released: true });
  });

  it.each(["envelope", "oversize"])("%s failure preserves existing listings and prior freshness", async (mode) => {
    const id = await source("freehire"); intercept(freehire);
    expect(await run(id)).toMatchObject({ outcome: "succeeded" });
    const before = await owner.query("SELECT last_success_at FROM app.job_sources WHERE id=$1", [id]);
    if (mode === "envelope") intercept({ data: [], wrongMeta: {} });
    else vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(MAX_JSON_BYTES + 1), { headers: { "content-type": "application/json" } })));
    expect(await run(id)).toMatchObject({ outcome: "failed", deactivatedJobs: 0, errorCode: mode === "envelope" ? "malformed_contract" : "payload_oversize" });
    const listings = await owner.query("SELECT active FROM app.job_source_listings WHERE source_id=$1", [id]);
    expect(listings.rows).toEqual([{ active: true }]);
    const after = await owner.query("SELECT last_success_at FROM app.job_sources WHERE id=$1", [id]);
    expect(after.rows).toEqual(before.rows);
  });
});
