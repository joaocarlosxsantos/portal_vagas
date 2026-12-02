import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool, type QueryResult } from "pg";
import { createFakeSourceAdapter, createTestAdapterRegistry } from "@/adapters/fake";
import { assertSafeTestTarget } from "@/db/guard";
import { FIXTURE_JOBS, FIXTURE_JOB_SOURCES } from "@/db/fixtures";
import {
  claimNextRunnableSyncLease,
  recoverExpiredLeases,
  releaseClaimedSyncSlot,
} from "@/services/sync/claim";
import { enqueueSourceRunIdempotent } from "@/db/repositories/sync-runs";
import { claimSyncSlot, releaseSyncSlot, renewSyncSlot } from "@/services/sync/leases";
import { executeClaimedBatch } from "@/services/sync/run-batch";

let syncPool: Pool;
let migratorClient: Client;

const testSourceId = FIXTURE_JOB_SOURCES[0]!.id;

beforeAll(async () => {
  const syncTarget = assertSafeTestTarget(process.env, "TEST_SYNC_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  syncPool = new Pool({
    connectionString: syncTarget.url,
    max: 4,
    connectionTimeoutMillis: 5000,
  });
  migratorClient = new Client({
    connectionString: migTarget.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");
});

afterAll(async () => {
  await syncPool?.end();
  await migratorClient?.end();
});

describe("QA02-D: concorrência de lease/fencing, fila única, full-text C#/.NET e replay", () => {
  it("dois claims simultâneos para a mesma fonte concedem lease a estritamente um vencedor", async () => {
    const sourceKey = `concurrent-test-${randomUUID()}`;
    const inserted = await syncPool.query<{ id: string }>(
      `INSERT INTO app.job_sources (key, tenant, scope_key, adapter_type, trusted_hosts)
       VALUES ($1, '', 'default', 'http_json', ARRAY['example.invalid'])
       RETURNING id`,
      [sourceKey]
    );
    const sourceId = inserted.rows[0]!.id;

    try {
      const claimSql = `
        UPDATE app.job_sources
        SET
          lease_token = $2::uuid,
          lease_version = lease_version + 1,
          lock_until = now() + interval '60 seconds'
        WHERE id = $1::uuid
          AND lease_version = 0
          AND (lock_until IS NULL OR lock_until < now())
        RETURNING id, lease_token, lease_version
      `;

      const token1 = randomUUID();
      const token2 = randomUUID();

      const [res1, res2] = await Promise.all([
        syncPool.query(claimSql, [sourceId, token1]),
        syncPool.query(claimSql, [sourceId, token2]),
      ]);

      const winners = [res1.rowCount ?? 0, res2.rowCount ?? 0];
      expect(winners.reduce((acc, n) => acc + n, 0)).toBe(1);
    } finally {
      await migratorClient.query("DELETE FROM app.job_sources WHERE id = $1", [
        sourceId,
      ]);
    }
  });

  it("índice único parcial de sync_runs permite apenas um run queued/running por fonte/scope", async () => {
    const scopeKey = `scope-${randomUUID()}`;
    const insertSql = `
      INSERT INTO app.sync_runs (source_id, scope_key, state)
      VALUES ($1::uuid, $2, 'queued')
      RETURNING id
    `;

    const results = await Promise.allSettled([
      syncPool.query<{ id: string }>(insertSql, [testSourceId, scopeKey]),
      syncPool.query<{ id: string }>(insertSql, [testSourceId, scopeKey]),
    ]);

    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<QueryResult<{ id: string }>> =>
        r.status === "fulfilled"
    );
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const createdRunId = fulfilled[0]!.value.rows[0]!.id;
    await migratorClient.query("DELETE FROM app.sync_runs WHERE id = $1", [
      createdRunId,
    ]);
  });

  it("impede duplicação por canonical_url em jobs e (source_id, external_id) em listings", async () => {
    const existingJob = FIXTURE_JOBS[0]!;

    await expect(
      syncPool.query(
        `INSERT INTO app.jobs (primary_source_id, canonical_url, title, content_hash)
         VALUES ($1, $2, 'Duplicada', $3)`,
        [existingJob.primarySourceId, existingJob.canonicalUrl, "7".repeat(64)]
      )
    ).rejects.toThrow();

    await expect(
      syncPool.query(
        `INSERT INTO app.job_source_listings (job_id, source_id, external_id, canonical_url)
         VALUES ($1, $2, $3, $4)`,
        [
          existingJob.id,
          existingJob.primarySourceId,
          existingJob.externalId,
          existingJob.canonicalUrl,
        ]
      )
    ).rejects.toThrow();
  });

  it("busca full-text parametrizada + stack_tags encontra C#/.NET", async () => {
    const res = await syncPool.query<{ id: string; title: string }>(
      `SELECT id, title
       FROM app.jobs
       WHERE is_active = true
         AND (
           search_document @@ websearch_to_tsquery('portuguese'::regconfig, $1)
           OR stack_tags @> ARRAY['C#', '.NET']::text[]
         )`,
      ["antifraude"]
    );

    expect(res.rows.some((r) => r.id === FIXTURE_JOBS[0]!.id)).toBe(true);
  });

  it("distingue replay de nonce e preserva idempotência de batch em ingest_receipts", async () => {
    const scopeKey = `receipt-scope-${randomUUID()}`;
    const runRes = await syncPool.query<{ id: string }>(
      `INSERT INTO app.sync_runs (source_id, scope_key, state)
       VALUES ($1::uuid, $2, 'running')
       RETURNING id`,
      [testSourceId, scopeKey]
    );
    const runId = runRes.rows[0]!.id;

    const batchId = `batch-${randomUUID()}`;
    const nonce1 = "a".repeat(64);
    const nonce2 = "b".repeat(64);
    const payloadHash = "c".repeat(64);

    try {
      const first = await syncPool.query<{ id: string }>(
        `INSERT INTO app.ingest_receipts
          (source_id, run_id, batch_id, nonce_hash, nonce_expires_at, retain_until, payload_hash, response_summary)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes', now() + interval '30 days', $5, '{"inserted":1}'::jsonb)
         RETURNING id`,
        [testSourceId, runId, batchId, nonce1, payloadHash]
      );
      const receiptId = first.rows[0]!.id;

      await expect(
        syncPool.query(
          `INSERT INTO app.ingest_receipts
            (source_id, run_id, batch_id, nonce_hash, nonce_expires_at, retain_until, payload_hash)
           VALUES ($1, $2, $3, $4, now() + interval '10 minutes', now() + interval '30 days', $5)`,
          [testSourceId, runId, `${batchId}-other`, nonce1, payloadHash]
        )
      ).rejects.toThrow();

      const retry = await syncPool.query<{ id: string }>(
        `INSERT INTO app.ingest_receipts
          (source_id, run_id, batch_id, nonce_hash, nonce_expires_at, retain_until, payload_hash)
         VALUES ($1, $2, $3, $4, now() + interval '10 minutes', now() + interval '30 days', $5)
         ON CONFLICT (source_id, run_id, batch_id) DO NOTHING
         RETURNING id`,
        [testSourceId, runId, batchId, nonce2, payloadHash]
      );
      expect(retry.rowCount).toBe(0);

      const existing = await syncPool.query<{
        id: string;
        response_summary: { inserted: number };
      }>(
        "SELECT id, response_summary FROM app.ingest_receipts WHERE source_id = $1 AND run_id = $2 AND batch_id = $3",
        [testSourceId, runId, batchId]
      );
      expect(existing.rows[0]?.id).toBe(receiptId);
      expect(existing.rows[0]?.response_summary).toEqual({ inserted: 1 });
    } finally {
      await migratorClient.query(
        "DELETE FROM app.ingest_receipts WHERE run_id = $1",
        [runId]
      );
      await migratorClient.query("DELETE FROM app.sync_runs WHERE id = $1", [
        runId,
      ]);
    }
  });

  it("limita globalmente a 2 fontes simultâneas via sync_slot no Postgres com proteção ABA", async () => {
    const claims = await Promise.all([
      claimSyncSlot(syncPool, 60),
      claimSyncSlot(syncPool, 60),
      claimSyncSlot(syncPool, 60),
    ]);

    const winners = claims.filter((c) => c.claimed);
    const rejected = claims.filter((c) => !c.claimed);
    expect(winners).toHaveLength(2);
    expect(rejected).toHaveLength(1);

    try {
      // Renovar com geração antiga deve falhar
      const w0 = winners[0]!;
      expect(await renewSyncSlot(syncPool, w0.keyHash, w0.generation - 1, 60)).toBe(false);
      expect(await renewSyncSlot(syncPool, w0.keyHash, w0.generation, 60)).toBe(true);

      // Liberar 1 slot permite novo claim
      expect(await releaseSyncSlot(syncPool, w0.keyHash, w0.generation)).toBe(true);
      const thirdClaim = await claimSyncSlot(syncPool, 60);
      expect(thirdClaim.claimed).toBe(true);
      if (thirdClaim.claimed) {
        await releaseSyncSlot(syncPool, thirdClaim.keyHash, thirdClaim.generation);
      }
    } finally {
      for (const w of winners) {
        await releaseSyncSlot(syncPool, w.keyHash, w.generation);
      }
    }
  });

  it("aplica fencing no commit e recupera lease vencida sem duplicar jobs nem sobrescrever dono novo", async () => {
    const sourceKey = `fencing-${randomUUID()}`;
    const srcRes = await migratorClient.query<{ id: string }>(
      `INSERT INTO app.job_sources (key, tenant, scope_key, adapter_type, trusted_hosts, enabled, ttl_seconds)
       VALUES ($1, '', 'default', 'http_json', ARRAY['example.invalid'], true, 7200)
       RETURNING id`,
      [sourceKey]
    );
    const sourceId = srcRes.rows[0]!.id;

    try {
      const { runId } = await enqueueSourceRunIdempotent(syncPool, sourceId, "default");
      const oldLease = await claimNextRunnableSyncLease(syncPool, { runId });
      expect(oldLease).not.toBeNull();
      const staleLease = oldLease!;

      // Simula expiração da lease do worker antigo e libera apenas o sync_slot local do teste
      await migratorClient.query(
        "UPDATE app.job_sources SET lock_until = clock_timestamp() - interval '5 seconds' WHERE id = $1::uuid",
        [sourceId]
      );
      await releaseClaimedSyncSlot(syncPool, staleLease);

      const recovered = await recoverExpiredLeases(syncPool);
      expect(recovered).toBeGreaterThanOrEqual(1);

      const newLease = await claimNextRunnableSyncLease(syncPool, { runId });
      expect(newLease).not.toBeNull();
      expect(newLease!.run.leaseToken).not.toBe(staleLease.run.leaseToken);
      expect(newLease!.run.leaseVersion).toBeGreaterThan(staleLease.run.leaseVersion);

      const staleUrl = `https://example.invalid/jobs/stale-${randomUUID()}`;
      const validUrl = `https://example.invalid/jobs/valid-${randomUUID()}`;

      // Worker antigo tenta commitar lote após perder lease -> fencing rejeita com rollback integral
      const staleResult = await executeClaimedBatch(syncPool, staleLease, {
        deadlineMs: Date.now() + 15_000,
        adapterRegistry: createTestAdapterRegistry({
          [sourceKey]: createFakeSourceAdapter({
            fetchBatch: async () => ({
              items: [
                {
                  externalId: "stale-1",
                  canonicalUrl: staleUrl,
                  title: "Vaga Zumbi",
                  company: null,
                  descriptionText: "Não deveria persistir.",
                  stackTags: ["typescript"],
                  contractType: "clt",
                  workMode: "remote",
                  seniority: "junior",
                  country: "BR",
                  location: null,
                  eligibleCountries: ["BR"],
                  salaryMin: null,
                  salaryMax: null,
                  currency: null,
                  salaryPeriod: "unknown",
                  publishedAt: null,
                  expiresAt: null,
                  contentHash: "",
                },
              ],
              nextCursor: null,
              hasMore: false,
              scopeAuthoritative: true,
            }),
          }),
        }),
      });
      expect(staleResult.outcome).toBe("lease_lost");

      const staleJobCheck = await migratorClient.query(
        "SELECT id FROM app.jobs WHERE canonical_url = $1",
        [staleUrl]
      );
      expect(staleJobCheck.rowCount).toBe(0);

      // Novo dono continua detentor do lease válido e grava normalmente
      const validResult = await executeClaimedBatch(syncPool, newLease!, {
        deadlineMs: Date.now() + 15_000,
        adapterRegistry: createTestAdapterRegistry({
          [sourceKey]: createFakeSourceAdapter({
            fetchBatch: async () => ({
              items: [
                {
                  externalId: "valid-1",
                  canonicalUrl: validUrl,
                  title: "Vaga Dono Novo",
                  company: null,
                  descriptionText: "Deve persistir normalmente.",
                  stackTags: ["typescript"],
                  contractType: "clt",
                  workMode: "remote",
                  seniority: "junior",
                  country: "BR",
                  location: null,
                  eligibleCountries: ["BR"],
                  salaryMin: null,
                  salaryMax: null,
                  currency: null,
                  salaryPeriod: "unknown",
                  publishedAt: null,
                  expiresAt: null,
                  contentHash: "",
                },
              ],
              nextCursor: null,
              hasMore: false,
              scopeAuthoritative: true,
            }),
          }),
        }),
      });
      expect(validResult.outcome).toBe("succeeded");

      const validJobCheck = await migratorClient.query(
        "SELECT id FROM app.jobs WHERE canonical_url = $1",
        [validUrl]
      );
      expect(validJobCheck.rowCount).toBe(1);
    } finally {
      await migratorClient.query("DELETE FROM app.ingest_receipts WHERE source_id = $1::uuid", [sourceId]);
      await migratorClient.query("DELETE FROM app.sync_runs WHERE source_id = $1::uuid", [sourceId]);
      await migratorClient.query("DELETE FROM app.job_source_listings WHERE source_id = $1::uuid", [sourceId]);
      await migratorClient.query("DELETE FROM app.jobs WHERE primary_source_id = $1::uuid", [sourceId]);
      await migratorClient.query("DELETE FROM app.job_sources WHERE id = $1::uuid", [sourceId]);
    }
  });
});
