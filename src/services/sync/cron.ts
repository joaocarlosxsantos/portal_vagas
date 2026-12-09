import "server-only";

import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import type { SyncAdapterRegistry } from "@/adapters/fake";
import { getAppEnv } from "@/lib/env";
import { jsonNoStore } from "@/lib/http/json";
import { runCronSyncCycle } from "@/services/sync/dispatcher";
import {
  assertAuthorizedCronRequest,
  parseCronSyncQuery,
  type CronSyncResponseDto,
} from "@/services/sync/schemas";

export interface CronSyncRouteOptions {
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
}

export async function handleCronSyncRequest(
  request: Request,
  options: CronSyncRouteOptions = {}
): Promise<NextResponse> {
  const env = options.env ?? process.env;

  assertAuthorizedCronRequest(request, env);
  const url = new URL(request.url);
  parseCronSyncQuery(url.searchParams);

  const appEnv = getAppEnv(env);
  if (!appEnv.SYNC_ENABLED) {
    const disabledPayload: CronSyncResponseDto = {
      enabled: false,
      processed: 0,
    };
    return jsonNoStore(disabledPayload, 200);
  }

  const result = await runCronSyncCycle({
    syncPool: options.syncPool,
    env,
    adapterRegistry: options.adapterRegistry,
    budgetMs: options.budgetMs,
    nowMs: options.nowMs,
    maxConcurrentWorkers: options.maxConcurrentWorkers,
    httpTimeoutMs: options.httpTimeoutMs,
    leaseRenewIntervalMs: options.leaseRenewIntervalMs,
    leaseTtlSeconds: options.leaseTtlSeconds,
    sameSourceIntervalMs: options.sameSourceIntervalMs,
    runCleanup: options.runCleanup,
    ensureDefaultSources: options.ensureDefaultSources,
  });

  const payload: CronSyncResponseDto = {
    enabled: true,
    processed: result.batchesExecuted,
    recoveredLeases: result.recoveredLeases,
    enqueuedRuns: result.enqueuedRuns,
    batchesExecuted: result.batchesExecuted,
    deferredRuns: result.deferredRuns,
    failedRuns: result.failedRuns,
    leaseConflicts: result.leaseConflicts,
    cleanup: result.cleanup,
  };

  return jsonNoStore(payload, 200);
}
