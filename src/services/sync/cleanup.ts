import "server-only";

import type { Pool } from "pg";
import { ensureVerifiedSyncPool } from "@/db/role-check";
import {
  SYNC_CLEANUP_BUCKET_GRACE_HOURS,
  SYNC_CLEANUP_RETENTION_DAYS,
} from "@/services/sync/schemas";

export interface SyncRetentionCleanupResult {
  deletedReceipts: number;
  deletedRuns: number;
  deletedBuckets: number;
}

/**
 * Executa limpeza segura usando a role `radardev_sync` via função SQL restrita
 * (`app.cleanup_sync_retention`), respeitando retenção mínima de 30 dias para
 * runs/recibos e 24h para buckets expirados, preservando sempre slots reservados.
 */
export async function runSyncRetentionCleanup(
  syncPool: Pool,
  options?: {
    retentionDays?: number;
    bucketGraceHours?: number;
  }
): Promise<SyncRetentionCleanupResult> {
  await ensureVerifiedSyncPool(syncPool);

  const retentionDays = Math.max(
    SYNC_CLEANUP_RETENTION_DAYS,
    Math.floor(options?.retentionDays ?? SYNC_CLEANUP_RETENTION_DAYS)
  );
  const bucketGraceHours = Math.max(
    SYNC_CLEANUP_BUCKET_GRACE_HOURS,
    Math.floor(options?.bucketGraceHours ?? SYNC_CLEANUP_BUCKET_GRACE_HOURS)
  );

  const res = await syncPool.query<{
    deleted_receipts: number;
    deleted_runs: number;
    deleted_buckets: number;
  }>(
    `SELECT deleted_receipts, deleted_runs, deleted_buckets
     FROM app.cleanup_sync_retention($1::integer, $2::integer)`,
    [retentionDays, bucketGraceHours]
  );

  const row = res.rows[0];
  return {
    deletedReceipts: Number(row?.deleted_receipts ?? 0),
    deletedRuns: Number(row?.deleted_runs ?? 0),
    deletedBuckets: Number(row?.deleted_buckets ?? 0),
  };
}
