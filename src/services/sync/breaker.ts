import "server-only";

import {
  SYNC_BREAKER_BASE_OPEN_SECONDS,
  SYNC_BREAKER_MAX_OPEN_SECONDS,
  SYNC_BREAKER_THRESHOLD_RUNS,
} from "@/services/sync/schemas";

export type BreakerState = "closed" | "open" | "half_open";

export interface BreakerUpdateResult {
  breakerState: BreakerState;
  failureCount: number;
  breakerUntil: Date | null;
}

export function isBreakerCurrentlyOpen(
  breakerState: BreakerState,
  breakerUntil: Date | null,
  nowMs: number = Date.now()
): boolean {
  if (breakerState !== "open" || !breakerUntil) {
    return false;
  }
  return breakerUntil.getTime() > nowMs;
}

export function computeBreakerOnSuccess(): BreakerUpdateResult {
  return {
    breakerState: "closed",
    failureCount: 0,
    breakerUntil: null,
  };
}

/**
 * Conta falhas definitivas por rodada (nunca por página ou retry intra-rodada):
 * - 3 rodadas falhas abrem circuito por 30 min;
 * - half_open com nova falha dobra o intervalo anterior até o teto de 24h;
 * - 401/403 (openImmediately) abre o circuito na hora.
 */
export function computeBreakerOnFailure(input: {
  currentState: BreakerState;
  currentFailureCount: number;
  openImmediately: boolean;
  nowMs?: number;
}): BreakerUpdateResult {
  const nowMs = input.nowMs ?? Date.now();
  const nextCount = input.openImmediately
    ? Math.max(input.currentFailureCount + 1, SYNC_BREAKER_THRESHOLD_RUNS)
    : input.currentFailureCount + 1;

  const shouldOpen =
    input.openImmediately ||
    input.currentState === "half_open" ||
    nextCount >= SYNC_BREAKER_THRESHOLD_RUNS;

  if (!shouldOpen) {
    return {
      breakerState: "closed",
      failureCount: nextCount,
      breakerUntil: null,
    };
  }

  const exponent = Math.max(0, nextCount - SYNC_BREAKER_THRESHOLD_RUNS);
  const openSeconds = Math.min(
    SYNC_BREAKER_MAX_OPEN_SECONDS,
    SYNC_BREAKER_BASE_OPEN_SECONDS * 2 ** exponent
  );

  return {
    breakerState: "open",
    failureCount: nextCount,
    breakerUntil: new Date(nowMs + openSeconds * 1000),
  };
}
