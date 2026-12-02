import "server-only";

import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import {
  claimHashSlot,
  releaseHashSlot,
} from "../../db/repositories/rate-limits.ts";
import { RateLimitError, ServiceUnavailableError } from "../../lib/errors.ts";
import { isDatabaseUnavailableError } from "../../lib/http/error-response.ts";

export const MAX_LOCAL_CONCURRENT_HASHES = 1;
export const DEFAULT_HASH_LEASE_SECONDS = 60;

let activeLocalHashes = 0;

export function getActiveLocalHashCount(): number {
  return activeLocalHashes;
}

export type HashBudgetRunner = <T>(fn: () => Promise<T>) => Promise<T>;

export async function runWithHashBudget<T>(
  fn: () => Promise<T>,
  options?: {
    pool?: Pool;
    env?: NodeJS.ProcessEnv;
    leaseSeconds?: number;
  }
): Promise<T> {
  if (activeLocalHashes >= MAX_LOCAL_CONCURRENT_HASHES) {
    throw new RateLimitError(
      2,
      "Servidor ocupado processando autenticação. Tente novamente em instantes."
    );
  }

  const pool = options?.pool ?? getAppPool(options?.env);
  const leaseSeconds = options?.leaseSeconds ?? DEFAULT_HASH_LEASE_SECONDS;

  activeLocalHashes += 1;
  try {
    let claim;
    try {
      claim = await claimHashSlot(pool, leaseSeconds);
    } catch (error) {
      if (error instanceof ServiceUnavailableError) {
        throw error;
      }
      if (isDatabaseUnavailableError(error)) {
        throw new ServiceUnavailableError(
          "Serviço temporariamente indisponível.",
          error
        );
      }
      throw error;
    }

    if (!claim.claimed) {
      throw new RateLimitError(
        claim.retryAfterSeconds,
        "Sistema temporariamente sobrecarregado. Aguarde antes de tentar novamente."
      );
    }

    try {
      return await fn();
    } finally {
      await releaseHashSlot(pool, claim.keyHash, claim.generation).catch(
        () => false
      );
    }
  } finally {
    activeLocalHashes -= 1;
  }
}
