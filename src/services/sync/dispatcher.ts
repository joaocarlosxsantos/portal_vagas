import "server-only";

import type { Pool } from "pg";
import { getSyncPool } from "@/db/client";
import {
  ensureAllowlistedSourcesInDb,
  type AllowlistedSourceSeed,
} from "@/db/repositories/sync-runs";
import {
  PRODUCTION_ADAPTER_REGISTRY,
  type SyncAdapterRegistry,
} from "@/adapters/registry";
import {
  claimNextRunnableSyncLease,
  recoverExpiredLeases,
} from "@/services/sync/claim";
import {
  runSyncRetentionCleanup,
  type SyncRetentionCleanupResult,
} from "@/services/sync/cleanup";
import { enqueueDueSourcesForCycle } from "@/services/sync/enqueue";
import {
  executeClaimedBatch,
  type ExecutedBatchSummary,
} from "@/services/sync/run-batch";
import { sleepWithAbort } from "@/services/sync/retry";
import {
  SYNC_GLOBAL_BUDGET_MS,
  SYNC_MAX_CONCURRENT_SOURCES,
  SYNC_SAME_SOURCE_MIN_INTERVAL_MS,
} from "@/services/sync/schemas";

export interface SyncDispatcherOptions {
  syncPool?: Pool;
  env?: NodeJS.ProcessEnv;
  adapterRegistry?: SyncAdapterRegistry;
  budgetMs?: number;
  nowMs?: () => number;
  maxConcurrentWorkers?: number;
  httpTimeoutMs?: number;
  leaseRenewIntervalMs?: number;
  leaseTtlSeconds?: number;
  sameSourceIntervalMs?: number;
  runCleanup?: boolean;
  ensureDefaultSources?: boolean;
  defaultSourceAllowlist?: readonly AllowlistedSourceSeed[];
}

const AUTO_ENABLE_SOURCE_KEYS = [
  "jobicy",
  "remoteok",
  "himalayas",
  "freehire",
  "github-issues-br",
  "programathor",
] as const;

export const AUTO_ENABLE_SOURCES: readonly AllowlistedSourceSeed[] = Object.freeze(
  AUTO_ENABLE_SOURCE_KEYS.map((key) => {
    const adapter = PRODUCTION_ADAPTER_REGISTRY.getAdapter(key);
    if (!adapter) {
      throw new Error(`Adaptador ausente no catálogo para allowlist: ${key}`);
    }
    const { policy } = adapter;
    const budget: Record<string, unknown> = {
      userCooldownSeconds: 60,
      attributionRequired: policy.attributionRequired,
    };
    if (policy.slowIngestOnly) {
      budget.slowIngestOnly = true;
      budget.detailFetchOnClick = false;
    }
    return Object.freeze({
      key: policy.key,
      tenant: "",
      scopeKey: "default",
      adapterType: policy.adapterType,
      trustedHosts: Object.freeze([...policy.trustedHosts]),
      ttlSeconds: policy.ttlSeconds,
      budget: Object.freeze(budget),
    });
  })
);

export interface CronCycleResult {
  recoveredLeases: number;
  enqueuedRuns: number;
  batchesExecuted: number;
  deferredRuns: number;
  failedRuns: number;
  leaseConflicts: number;
  cleanup: SyncRetentionCleanupResult | null;
  batches: ExecutedBatchSummary[];
}

export async function runCronSyncCycle(
  options: SyncDispatcherOptions = {}
): Promise<CronCycleResult> {
  const env = options.env ?? process.env;
  const syncPool = options.syncPool ?? getSyncPool(env);
  const nowFn = options.nowMs ?? Date.now;
  const budgetMs = options.budgetMs ?? SYNC_GLOBAL_BUDGET_MS;
  const deadlineMs = nowFn() + budgetMs;
  const maxWorkers = Math.max(
    1,
    Math.min(
      SYNC_MAX_CONCURRENT_SOURCES,
      options.maxConcurrentWorkers ?? SYNC_MAX_CONCURRENT_SOURCES
    )
  );

  if (options.ensureDefaultSources !== false) {
    await ensureAllowlistedSourcesInDb(
      syncPool,
      options.defaultSourceAllowlist ?? AUTO_ENABLE_SOURCES
    ).catch(() => undefined);
  }

  const recoveredLeases = await recoverExpiredLeases(syncPool);
  const enqueuedIds = await enqueueDueSourcesForCycle(syncPool);

  const batches: ExecutedBatchSummary[] = [];
  const lastFinishedAtBySource = new Map<string, number>();

  async function workerLoop(): Promise<void> {
    while (nowFn() + 1000 < deadlineMs) {
      const lease = await claimNextRunnableSyncLease(syncPool, {
        leaseTtlSeconds: options.leaseTtlSeconds,
      });

      if (!lease) {
        return;
      }

      const lastFinishedAt = lastFinishedAtBySource.get(lease.run.sourceId);
      const minGapMs =
        options.sameSourceIntervalMs ??
        SYNC_SAME_SOURCE_MIN_INTERVAL_MS[lease.run.adapterType];

      if (lastFinishedAt !== undefined && minGapMs > 0) {
        const elapsed = nowFn() - lastFinishedAt;
        const waitMs = minGapMs - elapsed;
        if (waitMs > 0 && nowFn() + waitMs + 1000 < deadlineMs) {
          await sleepWithAbort(waitMs);
        }
      }

      const summary = await executeClaimedBatch(syncPool, lease, {
        adapterRegistry: options.adapterRegistry,
        deadlineMs,
        nowMs: nowFn,
        httpTimeoutMs: options.httpTimeoutMs,
        leaseRenewIntervalMs: options.leaseRenewIntervalMs,
        leaseTtlSeconds: options.leaseTtlSeconds,
      });

      lastFinishedAtBySource.set(lease.run.sourceId, nowFn());
      batches.push(summary);

      // Evita spinning infinito se a mesma execução acabou de ser diferida com next_attempt_at futuro
      if (summary.outcome === "deferred" && batches.length >= 20) {
        return;
      }
    }
  }

  await Promise.all(
    Array.from({ length: maxWorkers }, () => workerLoop())
  );

  let cleanup: SyncRetentionCleanupResult | null = null;
  if (options.runCleanup !== false && nowFn() + 500 < deadlineMs) {
    cleanup = await runSyncRetentionCleanup(syncPool).catch(() => null);
  }

  return {
    recoveredLeases,
    enqueuedRuns: enqueuedIds.length,
    batchesExecuted: batches.length,
    deferredRuns: batches.filter((b) => b.outcome === "deferred").length,
    failedRuns: batches.filter(
      (b) => b.outcome === "failed" || b.outcome === "partial"
    ).length,
    leaseConflicts: batches.filter((b) => b.outcome === "lease_lost").length,
    cleanup,
    batches,
  };
}

/**
 * Executa exclusivamente UM lote limitado para o `runId` recém-agendado pelo refresh manual.
 * Usado dentro de `after(async () => ...)` após o commit do enqueue e retorno HTTP 202.
 */
export async function runBoundedAfterRefresh(
  runId: string,
  options: SyncDispatcherOptions = {}
): Promise<ExecutedBatchSummary | null> {
  const env = options.env ?? process.env;
  const syncPool = options.syncPool ?? getSyncPool(env);
  const nowFn = options.nowMs ?? Date.now;
  const deadlineMs = nowFn() + (options.budgetMs ?? SYNC_GLOBAL_BUDGET_MS);

  await recoverExpiredLeases(syncPool).catch(() => 0);

  const lease = await claimNextRunnableSyncLease(syncPool, {
    runId,
    leaseTtlSeconds: options.leaseTtlSeconds,
  });
  if (!lease) {
    return null;
  }

  return executeClaimedBatch(syncPool, lease, {
    adapterRegistry: options.adapterRegistry,
    deadlineMs,
    nowMs: nowFn,
    httpTimeoutMs: options.httpTimeoutMs,
    leaseRenewIntervalMs: options.leaseRenewIntervalMs,
    leaseTtlSeconds: options.leaseTtlSeconds,
  });
}
