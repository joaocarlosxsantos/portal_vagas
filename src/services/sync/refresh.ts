import "server-only";

import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import type { SyncAdapterRegistry } from "@/adapters/fake";
import { getAppPool, getSyncPool } from "@/db/client";
import { getSourceMetadataForRefresh } from "@/db/repositories/sync-runs";
import { getAppEnv } from "@/lib/env";
import { NotFoundError, ServiceUnavailableError } from "@/lib/errors";
import { isDatabaseUnavailableError } from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import { requireSession } from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import { assertUuidParam } from "@/services/jobs/schemas";
import { enforceSourceRefreshRateLimit } from "@/services/security/rate-limit";
import { runBoundedAfterRefresh } from "@/services/sync/dispatcher";
import {
  enqueueManualSourceRefresh,
  evaluateSourceEligibility,
} from "@/services/sync/enqueue";
import {
  strictEmptyRefreshBodySchema,
  type SourceRefreshResponseDto,
} from "@/services/sync/schemas";

export interface RefreshRouteOptions {
  pool?: Pool;
  syncPool?: Pool;
  env?: NodeJS.ProcessEnv;
  adapterRegistry?: SyncAdapterRegistry;
  scheduleAfter?: (task: () => Promise<void>) => void;
  budgetMs?: number;
  nowMs?: () => number;
  httpTimeoutMs?: number;
  leaseTtlSeconds?: number;
}

export async function handlePostRefreshSourceRequest(
  request: Request,
  rawSourceId: string,
  options: RefreshRouteOptions = {}
): Promise<NextResponse> {
  const env = options.env ?? process.env;
  const appPool = options.pool ?? getAppPool(env);

  assertAllowedMutationOrigin(request, env);
  const session = await requireSession(request, { pool: appPool, env });
  assertRequestCsrf(request, {
    expectedSessionTokenHash: session.tokenHash,
    env,
  });
  await parseJsonBody(request, strictEmptyRefreshBodySchema);
  const sourceId = assertUuidParam(rawSourceId, "id");

  if (!getAppEnv(env).SYNC_ENABLED) {
    throw new ServiceUnavailableError(
      "Sincronização de fontes desabilitada no momento.",
      undefined,
      "sync_disabled"
    );
  }

  let sourceMeta;
  try {
    sourceMeta = await getSourceMetadataForRefresh(appPool, sourceId);
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      throw new ServiceUnavailableError(
        "Serviço temporariamente indisponível.",
        error
      );
    }
    throw error;
  }

  if (!sourceMeta || !sourceMeta.enabled) {
    throw new NotFoundError("Fonte de vagas não encontrada ou desabilitada.");
  }

  const preEligibility = evaluateSourceEligibility(sourceMeta);
  if (!preEligibility.eligible) {
    const responseDto: SourceRefreshResponseDto = {
      sourceId: sourceMeta.id,
      queued: false,
      runId: null,
      reason:
        preEligibility.reason === "breaker_open" ? "breaker_open" : "fresh",
      nextEligibleAt: preEligibility.nextEligibleAt,
    };
    return jsonNoStore(responseDto, 202);
  }

  await enforceSourceRefreshRateLimit(
    { userId: session.userId, sourceId: sourceMeta.id },
    { pool: appPool, env }
  );

  const syncPool = options.syncPool ?? getSyncPool(env);
  const outcome = await enqueueManualSourceRefresh({
    sourceId: sourceMeta.id,
    syncPool,
    env,
  });

  if (outcome.shouldScheduleAfter && outcome.runId && options.scheduleAfter) {
    const runId = outcome.runId;
    options.scheduleAfter(async () => {
      await runBoundedAfterRefresh(runId, {
        syncPool,
        env,
        adapterRegistry: options.adapterRegistry,
        budgetMs: options.budgetMs,
        nowMs: options.nowMs,
        httpTimeoutMs: options.httpTimeoutMs,
        leaseTtlSeconds: options.leaseTtlSeconds,
      }).catch((err: unknown) => {
        console.error("[sync] after_refresh_failed", {
          runId,
          code:
            err && typeof err === "object" && "code" in err
              ? String((err as { code?: unknown }).code ?? "unknown")
              : "unknown",
        });
      });
    });
  }

  const dto: SourceRefreshResponseDto = {
    sourceId: outcome.sourceId,
    queued: outcome.queued,
    runId: outcome.runId,
    reason: outcome.reason,
    nextEligibleAt: outcome.nextEligibleAt,
  };

  return jsonNoStore(dto, 202);
}
