import "server-only";

import type { Pool } from "pg";
import type { AdapterType } from "@/adapters/contracts";
import type { BreakerState } from "@/services/sync/breaker";
import type { SourceSyncMetadataRow } from "./sync-runs-shared";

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
