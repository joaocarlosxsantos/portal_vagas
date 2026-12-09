import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { AdapterType } from "@/adapters/contracts";
import { ensureVerifiedSyncPool } from "@/db/role-check";
import {
  computeBreakerOnFailure,
  type BreakerState,
} from "@/services/sync/breaker";
import {
  SYNC_LEASE_TTL_SECONDS,
  type ValidatedSyncDraft,
} from "@/services/sync/schemas";

export class SyncLeaseLostError extends Error {
  constructor(message = "Lease de sincronização perdido antes do commit.") {
    super(message);
    this.name = "SyncLeaseLostError";
  }
}

export interface SourceSyncMetadataRow {
  id: string;
  key: string;
  tenant: string;
  scopeKey: string;
  adapterType: AdapterType;
  trustedHosts: string[];
  enabled: boolean;
  ttlSeconds: number;
  lastSuccessAt: Date | null;
  nextRefreshAt: Date | null;
  lockUntil: Date | null;
  breakerState: BreakerState;
  breakerUntil: Date | null;
  failureCount: number;
  dbNow: Date;
}

export interface ClaimedSyncRunContext {
  runId: string;
  sourceId: string;
  sourceKey: string;
  tenant: string;
  scopeKey: string;
  adapterType: AdapterType;
  trustedHosts: string[];
  ttlSeconds: number;
  budget: Record<string, unknown>;
  cursor: Record<string, unknown> | null;
  startedAt: Date;
  attemptCount: number;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  rejectedCount: number;
  leaseToken: string;
  leaseVersion: number;
  lockUntil: Date;
  breakerState: BreakerState;
  failureCount: number;
}

export async function withSyncTransaction<T>(
  syncPool: Pool,
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  await ensureVerifiedSyncPool(syncPool);
  const client = await syncPool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15000'");
    await client.query("SET LOCAL lock_timeout = '4000'");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getSourceMetadataForRefresh(
  pool: Pool,
  sourceId: string
): Promise<SourceSyncMetadataRow | null> {
  const res = await pool.query<{
    id: string;
    key: string;
    tenant: string;
    scope_key: string;
    adapter_type: AdapterType;
    trusted_hosts: string[];
    enabled: boolean;
    ttl_seconds: number;
    last_success_at: Date | null;
    next_refresh_at: Date | null;
    lock_until: Date | null;
    breaker_state: BreakerState;
    breaker_until: Date | null;
    failure_count: number;
    db_now: Date;
  }>(
    `SELECT
       id,
       key,
       tenant,
       scope_key,
       adapter_type,
       trusted_hosts,
       enabled,
       ttl_seconds,
       last_success_at,
       next_refresh_at,
       lock_until,
       breaker_state,
       breaker_until,
       failure_count,
       clock_timestamp() AS db_now
     FROM app.job_sources
     WHERE id = $1::uuid
     LIMIT 1`,
    [sourceId]
  );

  const row = res.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    key: row.key,
    tenant: row.tenant,
    scopeKey: row.scope_key,
    adapterType: row.adapter_type,
    trustedHosts: row.trusted_hosts ?? [],
    enabled: row.enabled,
    ttlSeconds: row.ttl_seconds,
    lastSuccessAt: row.last_success_at,
    nextRefreshAt: row.next_refresh_at,
    lockUntil: row.lock_until,
    breakerState: row.breaker_state,
    breakerUntil: row.breaker_until,
    failureCount: row.failure_count,
    dbNow: row.db_now,
  };
}

export async function enqueueSourceRunIdempotent(
  syncPool: Pool,
  sourceId: string,
  scopeKey: string
): Promise<{ runId: string; created: boolean }> {
  await ensureVerifiedSyncPool(syncPool);

  const inserted = await syncPool.query<{ id: string }>(
    `INSERT INTO app.sync_runs (source_id, scope_key, state)
     VALUES ($1::uuid, $2, 'queued')
     ON CONFLICT (source_id, scope_key) WHERE state IN ('queued', 'running')
     DO NOTHING
     RETURNING id`,
    [sourceId, scopeKey]
  );

  if (inserted.rows[0]) {
    return { runId: inserted.rows[0].id, created: true };
  }

  const existing = await syncPool.query<{ id: string }>(
    `SELECT id
     FROM app.sync_runs
     WHERE source_id = $1::uuid
       AND scope_key = $2
       AND state IN ('queued', 'running')
     ORDER BY requested_at ASC
     LIMIT 1`,
    [sourceId, scopeKey]
  );

  if (existing.rows[0]) {
    return { runId: existing.rows[0].id, created: false };
  }

  // Corrida rara caso o run anterior tenha acabado entre INSERT e SELECT: tenta 1x inserir novamente.
  const retryInsert = await syncPool.query<{ id: string }>(
    `INSERT INTO app.sync_runs (source_id, scope_key, state)
     VALUES ($1::uuid, $2, 'queued')
     ON CONFLICT (source_id, scope_key) WHERE state IN ('queued', 'running')
     DO UPDATE SET requested_at = app.sync_runs.requested_at
     RETURNING id`,
    [sourceId, scopeKey]
  );

  return {
    runId: retryInsert.rows[0]!.id,
    created: true,
  };
}

export async function enqueueDueEnabledSourcesInDb(
  syncPool: Pool,
  limit: number = 50
): Promise<string[]> {
  await ensureVerifiedSyncPool(syncPool);

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const res = await syncPool.query<{ id: string }>(
    `WITH due AS (
       SELECT s.id, s.scope_key
       FROM app.job_sources s
       WHERE s.enabled = true
         AND (s.next_refresh_at IS NULL OR s.next_refresh_at <= clock_timestamp())
         AND (
           s.breaker_state <> 'open'
           OR s.breaker_until IS NULL
           OR s.breaker_until <= clock_timestamp()
         )
       ORDER BY s.last_success_at ASC NULLS FIRST, s.key ASC
       LIMIT $1
     )
     INSERT INTO app.sync_runs (source_id, scope_key, state)
     SELECT due.id, due.scope_key, 'queued'
     FROM due
     ON CONFLICT (source_id, scope_key) WHERE state IN ('queued', 'running')
     DO NOTHING
     RETURNING id`,
    [safeLimit]
  );

  return res.rows.map((r) => r.id);
}

export async function recoverExpiredLeasesInDb(syncPool: Pool): Promise<number> {
  return withSyncTransaction(syncPool, async (client) => {
    const expiredSourcesRes = await client.query<{ id: string }>(
      `UPDATE app.job_sources
       SET
         lease_token = NULL,
         lock_until = NULL,
         lease_version = lease_version + 1
       WHERE lease_token IS NOT NULL
         AND lock_until <= clock_timestamp()
       RETURNING id`
    );

    const sourceIds = expiredSourcesRes.rows.map((r) => r.id);

    const requeuedRunsRes = await client.query<{ id: string }>(
      `UPDATE app.sync_runs r
       SET
         state = 'queued',
         lease_version = NULL
       FROM app.job_sources s
       WHERE r.source_id = s.id
         AND r.state = 'running'
         AND (
           s.id = ANY($1::uuid[])
           OR s.lease_token IS NULL
           OR s.lock_until IS NULL
           OR s.lock_until <= clock_timestamp()
         )
       RETURNING r.id`,
      [sourceIds]
    );

    return Math.max(sourceIds.length, requeuedRunsRes.rowCount ?? 0);
  });
}

export async function claimNextQueuedRunInDb(
  syncPool: Pool,
  options?: {
    runId?: string;
    leaseTtlSeconds?: number;
  }
): Promise<ClaimedSyncRunContext | null> {
  const leaseTtlSeconds = options?.leaseTtlSeconds ?? SYNC_LEASE_TTL_SECONDS;
  const targetRunId = options?.runId ?? null;

  return withSyncTransaction(syncPool, async (client) => {
    const candidateRes = await client.query<{
      run_id: string;
      source_id: string;
      source_key: string;
      tenant: string;
      scope_key: string;
      adapter_type: AdapterType;
      trusted_hosts: string[];
      ttl_seconds: number;
      budget: Record<string, unknown>;
      cursor: Record<string, unknown> | null;
      fetched_count: number;
      inserted_count: number;
      updated_count: number;
      rejected_count: number;
      breaker_state: BreakerState;
      failure_count: number;
    }>(
      `SELECT
         r.id AS run_id,
         s.id AS source_id,
         s.key AS source_key,
         s.tenant,
         r.scope_key,
         s.adapter_type,
         s.trusted_hosts,
         s.ttl_seconds,
         s.budget,
         r.cursor,
         r.fetched_count,
         r.inserted_count,
         r.updated_count,
         r.rejected_count,
         s.breaker_state,
         s.failure_count
       FROM app.sync_runs r
       JOIN app.job_sources s ON s.id = r.source_id
       WHERE r.state = 'queued'
         AND ($1::uuid IS NULL OR r.id = $1::uuid)
         AND (r.next_attempt_at IS NULL OR r.next_attempt_at <= clock_timestamp())
         AND s.enabled = true
         AND (s.lock_until IS NULL OR s.lock_until <= clock_timestamp())
         AND (
           s.breaker_state <> 'open'
           OR s.breaker_until IS NULL
           OR s.breaker_until <= clock_timestamp()
         )
       ORDER BY r.attempt_count ASC, r.updated_at ASC, s.last_success_at ASC NULLS FIRST, r.requested_at ASC, r.id ASC
       FOR UPDATE OF r, s SKIP LOCKED
       LIMIT 1`,
      [targetRunId]
    );

    const candidate = candidateRes.rows[0];
    if (!candidate) {
      return null;
    }

    const leaseToken = randomUUID();
    const updatedSourceRes = await client.query<{
      lease_version: string;
      lock_until: Date;
      breaker_state: BreakerState;
      failure_count: number;
    }>(
      `UPDATE app.job_sources
       SET
         lease_token = $2::uuid,
         lease_version = lease_version + 1,
         lock_until = clock_timestamp() + make_interval(secs => $3::integer),
         breaker_state = CASE
           WHEN breaker_state = 'open' THEN 'half_open'::app.breaker_state
           ELSE breaker_state
         END
       WHERE id = $1::uuid
       RETURNING lease_version::text, lock_until, breaker_state, failure_count`,
      [candidate.source_id, leaseToken, leaseTtlSeconds]
    );

    const updatedSource = updatedSourceRes.rows[0]!;
    const leaseVersion = Number.parseInt(updatedSource.lease_version, 10);

    const updatedRunRes = await client.query<{
      started_at: Date;
      attempt_count: number;
    }>(
      `UPDATE app.sync_runs
       SET
         state = 'running',
         started_at = COALESCE(started_at, clock_timestamp()),
         lease_version = $2::bigint,
         attempt_count = attempt_count + 1,
         next_attempt_at = NULL
       WHERE id = $1::uuid
       RETURNING started_at, attempt_count`,
      [candidate.run_id, leaseVersion]
    );

    const updatedRun = updatedRunRes.rows[0]!;
    return {
      runId: candidate.run_id,
      sourceId: candidate.source_id,
      sourceKey: candidate.source_key,
      tenant: candidate.tenant,
      scopeKey: candidate.scope_key,
      adapterType: candidate.adapter_type,
      trustedHosts: candidate.trusted_hosts ?? [],
      ttlSeconds: candidate.ttl_seconds,
      budget: candidate.budget ?? {},
      cursor: candidate.cursor,
      startedAt: updatedRun.started_at,
      attemptCount: updatedRun.attempt_count,
      fetchedCount: candidate.fetched_count,
      insertedCount: candidate.inserted_count,
      updatedCount: candidate.updated_count,
      rejectedCount: candidate.rejected_count,
      leaseToken,
      leaseVersion,
      lockUntil: updatedSource.lock_until,
      breakerState: updatedSource.breaker_state,
      failureCount: updatedSource.failure_count,
    };
  });
}

export async function renewSourceLeaseInDb(
  syncPool: Pool,
  input: {
    sourceId: string;
    leaseToken: string;
    leaseVersion: number;
    leaseTtlSeconds?: number;
  }
): Promise<boolean> {
  await ensureVerifiedSyncPool(syncPool);
  const ttl = input.leaseTtlSeconds ?? SYNC_LEASE_TTL_SECONDS;
  const res = await syncPool.query<{ id: string }>(
    `UPDATE app.job_sources
     SET lock_until = clock_timestamp() + make_interval(secs => $4::integer)
     WHERE id = $1::uuid
       AND lease_token = $2::uuid
       AND lease_version = $3::bigint
       AND lock_until > clock_timestamp()
     RETURNING id`,
    [input.sourceId, input.leaseToken, input.leaseVersion, ttl]
  );

  return (res.rowCount ?? 0) === 1;
}

function buildReceiptHashes(input: {
  sourceId: string;
  runId: string;
  batchId: string;
  leaseVersion: number;
  drafts: readonly ValidatedSyncDraft[];
}): { nonceHash: string; payloadHash: string } {
  const nonceHash = createHash("sha256")
    .update(
      `radardev:ingest-nonce:${input.sourceId}:${input.runId}:${input.batchId}:${input.leaseVersion}:${randomUUID()}`,
      "utf8"
    )
    .digest("hex");
  const payloadHash = createHash("sha256")
    .update(
      JSON.stringify(
        input.drafts.map((d) => ({
          externalId: d.externalId,
          canonicalUrl: d.canonicalUrl,
          contentHash: d.contentHash,
        }))
      ),
      "utf8"
    )
    .digest("hex");

  return { nonceHash, payloadHash };
}

export async function commitFencedBatchResultInDb(
  syncPool: Pool,
  input: {
    claimed: ClaimedSyncRunContext;
    batchId: string;
    fetchedCount: number;
    rejectedCount: number;
    drafts: readonly ValidatedSyncDraft[];
    nextCursor: Record<string, unknown> | null;
    hasMore: boolean;
    scopeAuthoritative: boolean;
  }
): Promise<{
  insertedCount: number;
  updatedCount: number;
  deactivatedListings: number;
  deactivatedJobs: number;
  finalRunState: "queued" | "partial" | "succeeded";
}> {
  if (input.hasMore && !input.nextCursor) {
    throw new Error(
      "Contrato inválido em commitFencedBatchResultInDb: hasMore=true exige nextCursor."
    );
  }
  if (!input.hasMore && input.nextCursor !== null) {
    throw new Error(
      "Contrato inválido em commitFencedBatchResultInDb: hasMore=false exige nextCursor=null."
    );
  }

  return withSyncTransaction(syncPool, async (client) => {
    const fencedRes = await client.query<{
      id: string;
      ttl_seconds: number;
    }>(
      `SELECT id, ttl_seconds
       FROM app.job_sources
       WHERE id = $1::uuid
         AND lease_token = $2::uuid
         AND lease_version = $3::bigint
         AND lock_until > clock_timestamp()
       FOR UPDATE`,
      [
        input.claimed.sourceId,
        input.claimed.leaseToken,
        input.claimed.leaseVersion,
      ]
    );

    if (fencedRes.rowCount !== 1) {
      throw new SyncLeaseLostError();
    }

    const runStateRes = await client.query<{
      rejected_count: number;
    }>(
      `SELECT rejected_count
       FROM app.sync_runs
       WHERE id = $1::uuid
       FOR UPDATE`,
      [input.claimed.runId]
    );
    const dbPriorRejectedCount = Number(
      runStateRes.rows[0]?.rejected_count ?? 0
    );

    const ttlSeconds = fencedRes.rows[0]!.ttl_seconds;
    const { nonceHash, payloadHash } = buildReceiptHashes({
      sourceId: input.claimed.sourceId,
      runId: input.claimed.runId,
      batchId: input.batchId,
      leaseVersion: input.claimed.leaseVersion,
      drafts: input.drafts,
    });

    const receiptRes = await client.query<{ id: string }>(
      `INSERT INTO app.ingest_receipts (
         source_id,
         run_id,
         batch_id,
         nonce_hash,
         nonce_expires_at,
         retain_until,
         payload_hash,
         response_summary
       ) VALUES (
         $1::uuid,
         $2::uuid,
         $3,
         $4,
         clock_timestamp() + interval '1 hour',
         clock_timestamp() + interval '35 days',
         $5,
         $6::jsonb
       )
       ON CONFLICT (source_id, run_id, batch_id) DO NOTHING
       RETURNING id`,
      [
        input.claimed.sourceId,
        input.claimed.runId,
        input.batchId,
        nonceHash,
        payloadHash,
        JSON.stringify({
          fetchedCount: input.fetchedCount,
          validCount: input.drafts.length,
          rejectedCount: input.rejectedCount,
          hasMore: input.hasMore,
        }),
      ]
    );

    let insertedCount = 0;
    let updatedCount = 0;
    const closedCandidateJobIds: string[] = [];
    const runStartedIso = input.claimed.startedAt.toISOString();

    if (receiptRes.rowCount === 1) {
      for (const draft of input.drafts) {
        const jobRes = await client.query<{ id: string; inserted: boolean }>(
          `INSERT INTO app.jobs (
             primary_source_id,
             canonical_url,
             title,
             company,
             description_text,
             stack_tags,
             contract_type,
             work_mode,
             seniority,
             country,
             location,
             eligible_countries,
             salary_min,
             salary_max,
             currency,
             salary_period,
             published_at,
             expires_at,
             first_seen_at,
             last_seen_at,
             verified_at,
             is_active,
             content_hash,
             extraction_evidence
           ) VALUES (
             $1::uuid,
             $2,
             $3,
             $4,
             $5,
             $6::text[],
             $7::app.contract_type,
             $8::app.work_mode,
             $9::app.seniority_level,
             $10,
             $11,
             $12::text[],
             $13::numeric,
             $14::numeric,
             $15::char(3),
             $16::app.salary_period,
             $17::timestamptz,
             $18::timestamptz,
             clock_timestamp(),
             GREATEST(clock_timestamp(), $19::timestamptz + interval '1 microsecond'),
             clock_timestamp(),
             $20,
             $21,
             $22::jsonb
           )
           ON CONFLICT (canonical_url) DO UPDATE SET
             title = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.title
               ELSE app.jobs.title
             END,
             company = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.company
               ELSE app.jobs.company
             END,
             description_text = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.description_text
               ELSE app.jobs.description_text
             END,
             stack_tags = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.stack_tags
               ELSE app.jobs.stack_tags
             END,
             contract_type = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.contract_type
               ELSE app.jobs.contract_type
             END,
             work_mode = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.work_mode
               ELSE app.jobs.work_mode
             END,
             seniority = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.seniority
               ELSE app.jobs.seniority
             END,
             country = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.country
               ELSE app.jobs.country
             END,
             location = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.location
               ELSE app.jobs.location
             END,
             eligible_countries = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.eligible_countries
               ELSE app.jobs.eligible_countries
             END,
             salary_min = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_min
               ELSE app.jobs.salary_min
             END,
             salary_max = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_max
               ELSE app.jobs.salary_max
             END,
             currency = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.currency
               ELSE app.jobs.currency
             END,
             salary_period = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_period
               ELSE app.jobs.salary_period
             END,
             published_at = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.published_at
               ELSE app.jobs.published_at
             END,
             expires_at = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.expires_at
               ELSE app.jobs.expires_at
             END,
             last_seen_at = EXCLUDED.last_seen_at,
             verified_at = clock_timestamp(),
             is_active = CASE
               WHEN EXCLUDED.is_active = true THEN true
               ELSE app.jobs.is_active
             END,
             content_hash = EXCLUDED.content_hash,
             extraction_evidence = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.extraction_evidence
               ELSE app.jobs.extraction_evidence
             END
           RETURNING id, (xmax = 0) AS inserted`,
          [
            input.claimed.sourceId,
            draft.canonicalUrl,
            draft.title,
            draft.company,
            draft.descriptionText,
            draft.stackTags,
            draft.contractType,
            draft.workMode,
            draft.seniority,
            draft.country,
            draft.location,
            draft.eligibleCountries,
            draft.salaryMin,
            draft.salaryMax,
            draft.currency,
            draft.salaryPeriod,
            draft.publishedAt ? draft.publishedAt.toISOString() : null,
            draft.expiresAt ? draft.expiresAt.toISOString() : null,
            runStartedIso,
            !draft.isClosed &&
              (draft.expiresAt === null || draft.expiresAt.getTime() > Date.now()),
            draft.contentHash,
            JSON.stringify(draft.extractionEvidence),
          ]
        );

        const jobRow = jobRes.rows[0]!;
        if (jobRow.inserted) {
          insertedCount += 1;
        } else {
          updatedCount += 1;
        }

        const listingActive =
          !draft.isClosed &&
          (draft.expiresAt === null || draft.expiresAt.getTime() > Date.now());

        await client.query(
          `INSERT INTO app.job_source_listings (
             job_id,
             source_id,
             external_id,
             canonical_url,
             application_url,
             attribution_text,
             attribution_url,
             link_rel_policy,
             last_seen_at,
             missed_scans,
             active
           ) VALUES (
             $1::uuid,
             $2::uuid,
             $3,
             $4,
             $5,
             $6,
             $7,
             $8,
             GREATEST(clock_timestamp(), $9::timestamptz + interval '1 microsecond'),
             0,
             $10
           )
           ON CONFLICT (source_id, external_id) DO UPDATE SET
             job_id = EXCLUDED.job_id,
             canonical_url = EXCLUDED.canonical_url,
             application_url = EXCLUDED.application_url,
             attribution_text = EXCLUDED.attribution_text,
             attribution_url = EXCLUDED.attribution_url,
             link_rel_policy = EXCLUDED.link_rel_policy,
             last_seen_at = EXCLUDED.last_seen_at,
             missed_scans = 0,
             active = EXCLUDED.active`,
          [
            jobRow.id,
            input.claimed.sourceId,
            draft.externalId,
            draft.canonicalUrl,
            draft.applicationUrl,
            draft.attributionText,
            draft.attributionUrl,
            draft.linkRelPolicy,
            runStartedIso,
            listingActive,
          ]
        );

        if (!listingActive) {
          closedCandidateJobIds.push(jobRow.id);
        }
      }
    }

    if (input.hasMore && input.nextCursor) {
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'queued',
           cursor = $2::jsonb,
           next_attempt_at = NULL,
           fetched_count = fetched_count + $3::integer,
           inserted_count = inserted_count + $4::integer,
           updated_count = updated_count + $5::integer,
           rejected_count = rejected_count + $6::integer,
           error_code = NULL
         WHERE id = $1::uuid`,
        [
          input.claimed.runId,
          JSON.stringify(input.nextCursor),
          receiptRes.rowCount === 1 ? input.fetchedCount : 0,
          insertedCount,
          updatedCount,
          receiptRes.rowCount === 1 ? input.rejectedCount : 0,
        ]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        insertedCount,
        updatedCount,
        deactivatedListings: 0,
        deactivatedJobs: 0,
        finalRunState: "queued",
      };
    }

    const effectiveBatchFetched =
      receiptRes.rowCount === 1 ? input.fetchedCount : 0;
    const effectiveBatchRejected =
      receiptRes.rowCount === 1 ? input.rejectedCount : 0;
    const totalRejectedCount = dbPriorRejectedCount + effectiveBatchRejected;
    const isCleanComplete = totalRejectedCount === 0;
    const effectiveScopeAuthoritative =
      Boolean(input.scopeAuthoritative) && isCleanComplete;

    if (!isCleanComplete) {
      // Progresso parcial válido permanece persistido, mas rejeições na rodada bloqueiam
      // tombstone (`missed_scans`), `succeeded` e atualização de `last_success_at`/`next_refresh_at`.
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'partial',
           cursor = NULL,
           finished_at = clock_timestamp(),
           next_attempt_at = NULL,
           fetched_count = fetched_count + $2::integer,
           inserted_count = inserted_count + $3::integer,
           updated_count = updated_count + $4::integer,
           rejected_count = rejected_count + $5::integer,
           error_code = 'partial_rejected_items'
         WHERE id = $1::uuid`,
        [
          input.claimed.runId,
          effectiveBatchFetched,
          insertedCount,
          updatedCount,
          effectiveBatchRejected,
        ]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        insertedCount,
        updatedCount,
        deactivatedListings: 0,
        deactivatedJobs: 0,
        finalRunState: "partial",
      };
    }

    let deactivatedListings = 0;
    const tombstoneCandidateJobIds = new Set<string>(closedCandidateJobIds);

    if (effectiveScopeAuthoritative) {
      const missedRes = await client.query<{
        id: string;
        job_id: string;
        missed_scans: number;
      }>(
        `UPDATE app.job_source_listings
         SET
           missed_scans = missed_scans + 1,
           active = CASE WHEN missed_scans + 1 >= 2 THEN false ELSE active END
         WHERE source_id = $1::uuid
           AND active = true
           AND last_seen_at < $2::timestamptz
         RETURNING id, job_id, missed_scans`,
        [input.claimed.sourceId, runStartedIso]
      );

      for (const row of missedRes.rows) {
        if (row.missed_scans >= 2) {
          deactivatedListings += 1;
          tombstoneCandidateJobIds.add(row.job_id);
        }
      }
    }

    let deactivatedJobs = 0;
    if (tombstoneCandidateJobIds.size > 0) {
      const deactJobsRes = await client.query<{ id: string }>(
        `UPDATE app.jobs j
         SET is_active = false
         WHERE j.id = ANY($1::uuid[])
           AND j.is_active = true
           AND NOT EXISTS (
             SELECT 1
             FROM app.job_source_listings l
             WHERE l.job_id = j.id
               AND l.active = true
           )
         RETURNING j.id`,
        [Array.from(tombstoneCandidateJobIds)]
      );
      deactivatedJobs = deactJobsRes.rowCount ?? 0;
    }

    await client.query(
      `UPDATE app.sync_runs
       SET
         state = 'succeeded',
         cursor = NULL,
         finished_at = clock_timestamp(),
         next_attempt_at = NULL,
         fetched_count = fetched_count + $2::integer,
         inserted_count = inserted_count + $3::integer,
         updated_count = updated_count + $4::integer,
         rejected_count = rejected_count + $5::integer,
         error_code = NULL
       WHERE id = $1::uuid`,
      [
        input.claimed.runId,
        effectiveBatchFetched,
        insertedCount,
        updatedCount,
        effectiveBatchRejected,
      ]
    );

    await client.query(
      `UPDATE app.job_sources
       SET
         last_success_at = clock_timestamp(),
         next_refresh_at = clock_timestamp() + make_interval(secs => $2::integer),
         failure_count = 0,
         breaker_state = 'closed',
         breaker_until = NULL,
         lease_token = NULL,
         lock_until = NULL
       WHERE id = $1::uuid`,
      [input.claimed.sourceId, ttlSeconds]
    );

    return {
      insertedCount,
      updatedCount,
      deactivatedListings,
      deactivatedJobs,
      finalRunState: "succeeded",
    };
  });
}

export async function commitFencedBatchFailureInDb(
  syncPool: Pool,
  input:
    | {
        mode: "defer";
        claimed: ClaimedSyncRunContext;
        delaySeconds: number;
        errorCode: string;
      }
    | {
        mode: "fail_run";
        claimed: ClaimedSyncRunContext;
        openBreakerImmediately: boolean;
        errorCode: string;
      }
): Promise<{
  finalRunState: "queued" | "partial" | "failed";
  breakerState: BreakerState;
}> {
  return withSyncTransaction(syncPool, async (client) => {
    const fencedRes = await client.query<{
      id: string;
      breaker_state: BreakerState;
      failure_count: number;
    }>(
      `SELECT id, breaker_state, failure_count
       FROM app.job_sources
       WHERE id = $1::uuid
         AND lease_token = $2::uuid
         AND lease_version = $3::bigint
         AND lock_until > clock_timestamp()
       FOR UPDATE`,
      [
        input.claimed.sourceId,
        input.claimed.leaseToken,
        input.claimed.leaseVersion,
      ]
    );

    if (fencedRes.rowCount !== 1) {
      throw new SyncLeaseLostError();
    }

    const sourceRow = fencedRes.rows[0]!;

    if (input.mode === "defer") {
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'queued',
           next_attempt_at = clock_timestamp() + make_interval(secs => $2::integer),
           error_code = $3
         WHERE id = $1::uuid`,
        [input.claimed.runId, input.delaySeconds, input.errorCode.slice(0, 64)]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        finalRunState: "queued",
        breakerState: sourceRow.breaker_state,
      };
    }

    const nextBreaker = computeBreakerOnFailure({
      currentState: sourceRow.breaker_state,
      currentFailureCount: sourceRow.failure_count,
      openImmediately: input.openBreakerImmediately,
    });

    const hasPartialProgress =
      input.claimed.insertedCount > 0 || input.claimed.updatedCount > 0;
    const finalRunState: "partial" | "failed" = hasPartialProgress
      ? "partial"
      : "failed";

    await client.query(
      `UPDATE app.sync_runs
       SET
         state = $2::app.sync_run_state,
         finished_at = clock_timestamp(),
         next_attempt_at = NULL,
         error_code = $3
       WHERE id = $1::uuid`,
      [input.claimed.runId, finalRunState, input.errorCode.slice(0, 64)]
    );

    await client.query(
      `UPDATE app.job_sources
       SET
         failure_count = $2::integer,
         breaker_state = $3::app.breaker_state,
         breaker_until = $4::timestamptz,
         lease_token = NULL,
         lock_until = NULL
       WHERE id = $1::uuid`,
      [
        input.claimed.sourceId,
        nextBreaker.failureCount,
        nextBreaker.breakerState,
        nextBreaker.breakerUntil ? nextBreaker.breakerUntil.toISOString() : null,
      ]
    );

    return {
      finalRunState,
      breakerState: nextBreaker.breakerState,
    };
  });
}

export interface AllowlistedSourceSeed {
  readonly key: string;
  readonly tenant: string;
  readonly scopeKey: string;
  readonly adapterType: AdapterType;
  readonly trustedHosts: readonly string[];
  readonly ttlSeconds: number;
  readonly budget: Record<string, unknown>;
}

/**
 * Garante a existência e ativação inicial (uma única vez) das fontes da allowlist
 * fixa sem histórico em `app.sync_runs` (nunca religa fontes desligadas após
 * alguma execução nem altera fontes fora da lista).
 */
export async function ensureAllowlistedSourcesInDb(
  syncPool: Pool,
  sources: readonly AllowlistedSourceSeed[]
): Promise<{ inserted: number; enabled: number }> {
  if (sources.length === 0) {
    return { inserted: 0, enabled: 0 };
  }

  return withSyncTransaction(syncPool, async (client) => {
    let inserted = 0;
    let enabled = 0;

    for (const source of sources) {
      const insertRes = await client.query<{ id: string }>(
        `INSERT INTO app.job_sources (
           key,
           tenant,
           scope_key,
           adapter_type,
           trusted_hosts,
           enabled,
           ttl_seconds,
           permission_status,
           budget
         )
         VALUES ($1, $2, $3, $4::app.adapter_type, $5::text[], true, $6, 'owner_approved', $7::jsonb)
         ON CONFLICT (key, tenant, scope_key) DO NOTHING
         RETURNING id`,
        [
          source.key,
          source.tenant,
          source.scopeKey,
          source.adapterType,
          [...source.trustedHosts],
          source.ttlSeconds,
          JSON.stringify({ ...source.budget, autoEnabled: true }),
        ]
      );

      if ((insertRes.rowCount ?? 0) > 0) {
        inserted += 1;
        continue;
      }

      const updateRes = await client.query<{ id: string }>(
        `UPDATE app.job_sources s
         SET
           enabled = true,
           budget = COALESCE(s.budget, '{}'::jsonb) || '{"autoEnabled": true}'::jsonb
         WHERE s.key = $1
           AND s.tenant = $2
           AND s.scope_key = $3
           AND s.enabled = false
           AND s.last_success_at IS NULL
           AND COALESCE(s.budget->>'autoEnabled', '') <> 'true'
           AND NOT EXISTS (
             SELECT 1
             FROM app.sync_runs r
             WHERE r.source_id = s.id
           )
         RETURNING s.id`,
        [source.key, source.tenant, source.scopeKey]
      );

      if ((updateRes.rowCount ?? 0) > 0) {
        enabled += 1;
      }
    }

    return { inserted, enabled };
  });
}
