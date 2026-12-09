import "server-only";

import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import type { AdapterType } from "@/adapters/contracts";
import { ensureVerifiedSyncPool } from "@/db/role-check";
import type { BreakerState } from "@/services/sync/breaker";
import { SYNC_LEASE_TTL_SECONDS } from "@/services/sync/schemas";
import {
  withSyncTransaction,
  type ClaimedSyncRunContext,
} from "./sync-runs-shared";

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
