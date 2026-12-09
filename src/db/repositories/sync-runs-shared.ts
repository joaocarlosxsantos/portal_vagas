import "server-only";

import type { Pool, PoolClient } from "pg";
import type { AdapterType } from "@/adapters/contracts";
import { ensureVerifiedSyncPool } from "@/db/role-check";
import type { BreakerState } from "@/services/sync/breaker";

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
