import "server-only";

import type { Pool } from "pg";
import {
  claimNextQueuedRunInDb,
  recoverExpiredLeasesInDb,
  renewSourceLeaseInDb,
  type ClaimedSyncRunContext,
} from "@/db/repositories/sync-runs";
import {
  claimSyncSlot,
  releaseSyncSlot,
  renewSyncSlot,
} from "@/services/sync/leases";
import {
  SYNC_LEASE_RENEW_INTERVAL_SECONDS,
  SYNC_LEASE_TTL_SECONDS,
} from "@/services/sync/schemas";

export interface ClaimedSyncLease {
  run: ClaimedSyncRunContext;
  slotKeyHash: string;
  slotGeneration: number;
}

export async function recoverExpiredLeases(syncPool: Pool): Promise<number> {
  return recoverExpiredLeasesInDb(syncPool);
}

/**
 * Reivindica atomicamente um slot global de concorrência (máx. 2 fontes simultâneas)
 * e o lease exclusivo de uma execução `queued` em `job_sources` + `sync_runs`.
 */
export async function claimNextRunnableSyncLease(
  syncPool: Pool,
  options?: {
    runId?: string;
    leaseTtlSeconds?: number;
  }
): Promise<ClaimedSyncLease | null> {
  const leaseTtlSeconds = options?.leaseTtlSeconds ?? SYNC_LEASE_TTL_SECONDS;
  const slot = await claimSyncSlot(syncPool, leaseTtlSeconds);
  if (!slot.claimed) {
    return null;
  }

  try {
    const run = await claimNextQueuedRunInDb(syncPool, {
      runId: options?.runId,
      leaseTtlSeconds,
    });
    if (!run) {
      await releaseSyncSlot(syncPool, slot.keyHash, slot.generation).catch(
        () => false
      );
      return null;
    }

    return {
      run,
      slotKeyHash: slot.keyHash,
      slotGeneration: slot.generation,
    };
  } catch (error) {
    await releaseSyncSlot(syncPool, slot.keyHash, slot.generation).catch(
      () => false
    );
    throw error;
  }
}

export async function releaseClaimedSyncSlot(
  syncPool: Pool,
  lease: ClaimedSyncLease
): Promise<void> {
  await releaseSyncSlot(syncPool, lease.slotKeyHash, lease.slotGeneration).catch(
    () => false
  );
}

export function startLeaseHeartbeat(
  syncPool: Pool,
  lease: ClaimedSyncLease,
  onLeaseLost: () => void,
  options?: {
    renewIntervalMs?: number;
    leaseTtlSeconds?: number;
  }
): () => void {
  const intervalMs =
    options?.renewIntervalMs ?? SYNC_LEASE_RENEW_INTERVAL_SECONDS * 1000;
  const leaseTtlSeconds = options?.leaseTtlSeconds ?? SYNC_LEASE_TTL_SECONDS;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) {
      return;
    }

    void Promise.all([
      renewSourceLeaseInDb(syncPool, {
        sourceId: lease.run.sourceId,
        leaseToken: lease.run.leaseToken,
        leaseVersion: lease.run.leaseVersion,
        leaseTtlSeconds,
      }),
      renewSyncSlot(
        syncPool,
        lease.slotKeyHash,
        lease.slotGeneration,
        leaseTtlSeconds
      ),
    ])
      .then(([sourceAlive, slotAlive]) => {
        if (!stopped && (!sourceAlive || !slotAlive)) {
          onLeaseLost();
        }
      })
      .catch(() => undefined);
  }, intervalMs);

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
