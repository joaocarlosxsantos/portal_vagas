import "server-only";

import type { Pool } from "pg";
import type { SourceFetchResult } from "@/adapters/contracts";
import {
  PRODUCTION_ADAPTER_REGISTRY,
  type SyncAdapterRegistry,
} from "@/adapters/fake";
import {
  commitFencedBatchFailureInDb,
  commitFencedBatchResultInDb,
  SyncLeaseLostError,
} from "@/db/repositories/sync-runs";
import {
  releaseClaimedSyncSlot,
  startLeaseHeartbeat,
  type ClaimedSyncLease,
} from "@/services/sync/claim";
import {
  classifySyncError,
  computeRetryDecision,
  sleepWithAbort,
  SyncAdapterError,
} from "@/services/sync/retry";
import {
  sanitizeNormalizedJobDraft,
  SYNC_HTTP_TIMEOUT_MS,
  SYNC_LEASE_TTL_SECONDS,
  SYNC_MAX_ITEMS_PER_BATCH,
  type ValidatedSyncDraft,
} from "@/services/sync/schemas";

export interface ExecuteBatchOptions {
  adapterRegistry?: SyncAdapterRegistry;
  deadlineMs: number;
  nowMs?: () => number;
  httpTimeoutMs?: number;
  leaseRenewIntervalMs?: number;
  leaseTtlSeconds?: number;
  rng?: () => number;
}

export interface ExecutedBatchSummary {
  runId: string;
  sourceId: string;
  outcome: "succeeded" | "continued" | "deferred" | "failed" | "lease_lost";
  insertedCount: number;
  updatedCount: number;
  rejectedCount: number;
  deactivatedJobs: number;
  errorCode: string | null;
}

function resolveBatchId(
  runId: string,
  attemptCount: number,
  cursor: Record<string, unknown> | null
): string {
  const cursorMarker =
    cursor && typeof cursor.page === "number"
      ? `p${cursor.page}`
      : cursor
        ? "c"
        : "p1";
  return `${runId}:a${attemptCount}:${cursorMarker}`;
}

export async function executeClaimedBatch(
  syncPool: Pool,
  lease: ClaimedSyncLease,
  options: ExecuteBatchOptions
): Promise<ExecutedBatchSummary> {
  const nowFn = options.nowMs ?? Date.now;
  const registry = options.adapterRegistry ?? PRODUCTION_ADAPTER_REGISTRY;
  const httpTimeoutMs = options.httpTimeoutMs ?? SYNC_HTTP_TIMEOUT_MS;
  const leaseAbort = new AbortController();

  const stopHeartbeat = startLeaseHeartbeat(
    syncPool,
    lease,
    () => {
      leaseAbort.abort(new SyncLeaseLostError());
    },
    {
      renewIntervalMs: options.leaseRenewIntervalMs,
      leaseTtlSeconds: options.leaseTtlSeconds ?? SYNC_LEASE_TTL_SECONDS,
    }
  );

  try {
    const adapter = registry.getAdapter(lease.run.sourceKey);
    if (!adapter) {
      await commitFencedBatchFailureInDb(syncPool, {
        mode: "fail_run",
        claimed: lease.run,
        openBreakerImmediately: false,
        errorCode: "adapter_unavailable",
      });
      return {
        runId: lease.run.runId,
        sourceId: lease.run.sourceId,
        outcome: "failed",
        insertedCount: 0,
        updatedCount: 0,
        rejectedCount: 0,
        deactivatedJobs: 0,
        errorCode: "adapter_unavailable",
      };
    }

    let retryIndex = 0;
    let fetchResult: SourceFetchResult | null = null;

    while (true) {
      const remainingBudgetMs = options.deadlineMs - nowFn();
      if (remainingBudgetMs <= 500 || leaseAbort.signal.aborted) {
        const res = await commitFencedBatchFailureInDb(syncPool, {
          mode: "defer",
          claimed: lease.run,
          delaySeconds: 1,
          errorCode: "budget_exhausted",
        });
        return {
          runId: lease.run.runId,
          sourceId: lease.run.sourceId,
          outcome: res.finalRunState === "queued" ? "deferred" : "failed",
          insertedCount: 0,
          updatedCount: 0,
          rejectedCount: 0,
          deactivatedJobs: 0,
          errorCode: "budget_exhausted",
        };
      }

      const attemptController = new AbortController();
      const attemptTimeoutMs = Math.min(httpTimeoutMs, remainingBudgetMs);
      const timeoutHandle = setTimeout(() => {
        attemptController.abort(
          new SyncAdapterError({
            category: "transient",
            errorCode: "http_timeout",
            message: "Timeout ao consultar fonte externa.",
          })
        );
      }, attemptTimeoutMs);

      const onLeaseAbort = () => {
        attemptController.abort(leaseAbort.signal.reason);
      };
      leaseAbort.signal.addEventListener("abort", onLeaseAbort, { once: true });

      try {
        fetchResult = await adapter.fetchBatch({
          scopeKey: lease.run.scopeKey,
          cursor: lease.run.cursor,
          limit: SYNC_MAX_ITEMS_PER_BATCH,
          signal: attemptController.signal,
        });
        break;
      } catch (error) {
        if (leaseAbort.signal.aborted) {
          return {
            runId: lease.run.runId,
            sourceId: lease.run.sourceId,
            outcome: "lease_lost",
            insertedCount: 0,
            updatedCount: 0,
            rejectedCount: 0,
            deactivatedJobs: 0,
            errorCode: "lease_lost",
          };
        }

        const classified = classifySyncError(error);
        const decision = computeRetryDecision({
          category: classified.category,
          errorCode: classified.errorCode,
          retryIndex,
          retryAfterSeconds: classified.retryAfterSeconds,
          remainingBudgetMs: options.deadlineMs - nowFn(),
          rng: options.rng,
        });

        if (decision.action === "retry_in_budget") {
          retryIndex += 1;
          const slept = await sleepWithAbort(decision.delayMs, leaseAbort.signal);
          if (!slept) {
            return {
              runId: lease.run.runId,
              sourceId: lease.run.sourceId,
              outcome: "lease_lost",
              insertedCount: 0,
              updatedCount: 0,
              rejectedCount: 0,
              deactivatedJobs: 0,
              errorCode: "lease_lost",
            };
          }
          continue;
        }

        if (decision.action === "defer_queue") {
          await commitFencedBatchFailureInDb(syncPool, {
            mode: "defer",
            claimed: lease.run,
            delaySeconds: decision.delaySeconds,
            errorCode: decision.errorCode,
          });
          return {
            runId: lease.run.runId,
            sourceId: lease.run.sourceId,
            outcome: "deferred",
            insertedCount: 0,
            updatedCount: 0,
            rejectedCount: 0,
            deactivatedJobs: 0,
            errorCode: decision.errorCode,
          };
        }

        await commitFencedBatchFailureInDb(syncPool, {
          mode: "fail_run",
          claimed: lease.run,
          openBreakerImmediately: decision.openBreakerImmediately,
          errorCode: decision.errorCode,
        });
        return {
          runId: lease.run.runId,
          sourceId: lease.run.sourceId,
          outcome: "failed",
          insertedCount: 0,
          updatedCount: 0,
          rejectedCount: 0,
          deactivatedJobs: 0,
          errorCode: decision.errorCode,
        };
      } finally {
        clearTimeout(timeoutHandle);
        leaseAbort.signal.removeEventListener("abort", onLeaseAbort);
      }
    }

    if (!fetchResult || !Array.isArray(fetchResult.items)) {
      await commitFencedBatchFailureInDb(syncPool, {
        mode: "fail_run",
        claimed: lease.run,
        openBreakerImmediately: false,
        errorCode: "malformed_contract",
      });
      return {
        runId: lease.run.runId,
        sourceId: lease.run.sourceId,
        outcome: "failed",
        insertedCount: 0,
        updatedCount: 0,
        rejectedCount: 0,
        deactivatedJobs: 0,
        errorCode: "malformed_contract",
      };
    }

    const rawItems = fetchResult.items.slice(0, SYNC_MAX_ITEMS_PER_BATCH);
    const validDrafts: ValidatedSyncDraft[] = [];
    let rejectedCount = Math.max(0, fetchResult.items.length - rawItems.length);

    for (const rawDraft of rawItems) {
      const checked = sanitizeNormalizedJobDraft(rawDraft);
      if (checked.valid) {
        validDrafts.push(checked.draft);
      } else {
        rejectedCount += 1;
      }
    }

    const hasMore = Boolean(fetchResult.hasMore && fetchResult.nextCursor);
    const batchId = resolveBatchId(
      lease.run.runId,
      lease.run.attemptCount,
      lease.run.cursor
    );

    const committed = await commitFencedBatchResultInDb(syncPool, {
      claimed: lease.run,
      batchId,
      fetchedCount: rawItems.length,
      rejectedCount,
      drafts: validDrafts,
      nextCursor: hasMore ? fetchResult.nextCursor : null,
      hasMore,
      scopeAuthoritative: !hasMore && Boolean(fetchResult.scopeAuthoritative),
    });

    return {
      runId: lease.run.runId,
      sourceId: lease.run.sourceId,
      outcome: committed.finalRunState === "queued" ? "continued" : "succeeded",
      insertedCount: committed.insertedCount,
      updatedCount: committed.updatedCount,
      rejectedCount,
      deactivatedJobs: committed.deactivatedJobs,
      errorCode: null,
    };
  } catch (error) {
    if (error instanceof SyncLeaseLostError) {
      return {
        runId: lease.run.runId,
        sourceId: lease.run.sourceId,
        outcome: "lease_lost",
        insertedCount: 0,
        updatedCount: 0,
        rejectedCount: 0,
        deactivatedJobs: 0,
        errorCode: "lease_lost",
      };
    }
    throw error;
  } finally {
    stopHeartbeat();
    await releaseClaimedSyncSlot(syncPool, lease);
  }
}
