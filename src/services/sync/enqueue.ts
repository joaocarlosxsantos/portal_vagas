import "server-only";

import type { Pool } from "pg";
import { getSyncPool } from "@/db/client";
import {
  enqueueDueEnabledSourcesInDb,
  enqueueSourceRunIdempotent,
  getSourceMetadataForRefresh,
  type SourceSyncMetadataRow,
} from "@/db/repositories/sync-runs";
import { NotFoundError, ServiceUnavailableError } from "@/lib/errors";
import { isDatabaseUnavailableError } from "@/lib/http/error-response";
import { isBreakerCurrentlyOpen } from "@/services/sync/breaker";
import type { SourceRefreshResponseDto } from "@/services/sync/schemas";

export interface EnqueueRefreshOutcome extends SourceRefreshResponseDto {
  shouldScheduleAfter: boolean;
}

export function evaluateSourceEligibility(
  source: SourceSyncMetadataRow
): {
  eligible: boolean;
  reason: "eligible" | "fresh" | "breaker_open";
  nextEligibleAt: string | null;
} {
  const nowMs = source.dbNow.getTime();

  if (isBreakerCurrentlyOpen(source.breakerState, source.breakerUntil, nowMs)) {
    return {
      eligible: false,
      reason: "breaker_open",
      nextEligibleAt: source.breakerUntil
        ? source.breakerUntil.toISOString()
        : null,
    };
  }

  const freshUntil =
    source.nextRefreshAt ??
    (source.lastSuccessAt
      ? new Date(source.lastSuccessAt.getTime() + source.ttlSeconds * 1000)
      : null);

  if (freshUntil && freshUntil.getTime() > nowMs) {
    return {
      eligible: false,
      reason: "fresh",
      nextEligibleAt: freshUntil.toISOString(),
    };
  }

  return {
    eligible: true,
    reason: "eligible",
    nextEligibleAt: new Date(nowMs + source.ttlSeconds * 1000).toISOString(),
  };
}

/**
 * Enfileira refresh manual de uma fonte habilitada/elegível usando `radardev_sync`.
 * Só sinaliza `shouldScheduleAfter = true` quando esta chamada criou o novo run
 * após o commit bem-sucedido no banco.
 */
export async function enqueueManualSourceRefresh(input: {
  sourceId: string;
  syncPool?: Pool;
  env?: NodeJS.ProcessEnv;
}): Promise<EnqueueRefreshOutcome> {
  const env = input.env ?? process.env;
  const syncPool = input.syncPool ?? getSyncPool(env);

  try {
    const source = await getSourceMetadataForRefresh(syncPool, input.sourceId);
    if (!source || !source.enabled) {
      throw new NotFoundError("Fonte de vagas não encontrada ou desabilitada.");
    }

    const eligibility = evaluateSourceEligibility(source);
    if (!eligibility.eligible) {
      return {
        sourceId: source.id,
        queued: false,
        runId: null,
        reason: eligibility.reason === "breaker_open" ? "breaker_open" : "fresh",
        nextEligibleAt: eligibility.nextEligibleAt,
        shouldScheduleAfter: false,
      };
    }

    const enqueued = await enqueueSourceRunIdempotent(
      syncPool,
      source.id,
      source.scopeKey
    );

    return {
      sourceId: source.id,
      queued: true,
      runId: enqueued.runId,
      reason: enqueued.created ? "queued" : "already_queued",
      nextEligibleAt: eligibility.nextEligibleAt,
      shouldScheduleAfter: enqueued.created,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ServiceUnavailableError) {
      throw error;
    }
    if (isDatabaseUnavailableError(error)) {
      throw new ServiceUnavailableError(
        "Serviço de sincronização temporariamente indisponível.",
        error
      );
    }
    throw error;
  }
}

export async function enqueueDueSourcesForCycle(
  syncPool: Pool,
  limit: number = 25
): Promise<string[]> {
  return enqueueDueEnabledSourcesInDb(syncPool, limit);
}

/**
 * Busca pode enfileirar fontes vencidas em número limitado via `getSyncPool` sem
 * aguardar coleta e sem quebrar a busca se o subsistema de sync estiver indisponível.
 */
export async function enqueueStaleSourcesFromSearchBestEffort(input: {
  staleSourceIds: readonly string[];
  syncPool?: Pool;
  env?: NodeJS.ProcessEnv;
  maxSources?: number;
}): Promise<number> {
  const maxSources = input.maxSources ?? 2;
  const candidateIds = input.staleSourceIds.slice(0, maxSources);
  if (candidateIds.length === 0) {
    return 0;
  }

  const env = input.env ?? process.env;
  let syncPool: Pool;
  try {
    syncPool = input.syncPool ?? getSyncPool(env);
  } catch {
    return 0;
  }

  let queuedCount = 0;
  for (const sourceId of candidateIds) {
    try {
      const outcome = await enqueueManualSourceRefresh({
        sourceId,
        syncPool,
        env,
      });
      if (outcome.queued) {
        queuedCount += 1;
      }
    } catch {
      // Falha em sync jamais derruba nem atrasa o catálogo retornado ao usuário.
    }
  }

  return queuedCount;
}
