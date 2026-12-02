import "server-only";

import {
  SYNC_MAX_RETRIES_PER_BATCH,
} from "@/services/sync/schemas";

export type SyncErrorCategory =
  | "rate_limit"
  | "transient"
  | "client_config"
  | "auth_blocked"
  | "oversize"
  | "malformed"
  | "aborted"
  | "adapter_unavailable";

export class SyncAdapterError extends Error {
  readonly category: SyncErrorCategory;
  readonly errorCode: string;
  readonly httpStatus?: number;
  readonly retryAfterSeconds?: number;

  constructor(options: {
    category: SyncErrorCategory;
    errorCode?: string;
    message: string;
    httpStatus?: number;
    retryAfterSeconds?: number;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "SyncAdapterError";
    this.category = options.category;
    this.errorCode = options.errorCode ?? options.category;
    this.httpStatus = options.httpStatus;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function parseRetryAfterSeconds(
  rawHeader: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!rawHeader) {
    return null;
  }

  const trimmed = rawHeader.trim();
  if (!trimmed) {
    return null;
  }

  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? Math.max(1, parsed) : null;
  }

  const dateMs = Date.parse(trimmed);
  if (Number.isNaN(dateMs)) {
    return null;
  }

  const diffSeconds = Math.ceil((dateMs - nowMs) / 1000);
  return Math.max(1, diffSeconds);
}

export function classifySyncError(error: unknown): {
  category: SyncErrorCategory;
  errorCode: string;
  retryAfterSeconds: number | null;
} {
  if (error instanceof SyncAdapterError) {
    return {
      category: error.category,
      errorCode: error.errorCode,
      retryAfterSeconds: error.retryAfterSeconds ?? null,
    };
  }

  if (error instanceof Error && error.name === "AbortError") {
    return {
      category: "transient",
      errorCode: "timeout_or_aborted",
      retryAfterSeconds: null,
    };
  }

  return {
    category: "transient",
    errorCode: "upstream_error",
    retryAfterSeconds: null,
  };
}

export type SyncRetryDecision =
  | {
      action: "retry_in_budget";
      delayMs: number;
      errorCode: string;
    }
  | {
      action: "defer_queue";
      delaySeconds: number;
      errorCode: string;
    }
  | {
      action: "fail_run";
      openBreakerImmediately: boolean;
      errorCode: string;
    };

export function computeRetryDecision(input: {
  category: SyncErrorCategory;
  errorCode: string;
  retryIndex: number;
  retryAfterSeconds: number | null;
  remainingBudgetMs: number;
  maxRetries?: number;
  rng?: () => number;
}): SyncRetryDecision {
  const maxRetries = input.maxRetries ?? SYNC_MAX_RETRIES_PER_BATCH;

  if (input.category === "auth_blocked") {
    return {
      action: "fail_run",
      openBreakerImmediately: true,
      errorCode: input.errorCode,
    };
  }

  if (
    input.category === "client_config" ||
    input.category === "oversize" ||
    input.category === "malformed" ||
    input.category === "adapter_unavailable"
  ) {
    return {
      action: "fail_run",
      openBreakerImmediately: false,
      errorCode: input.errorCode,
    };
  }

  const rng = input.rng ?? Math.random;
  const jitterMs = Math.floor(Math.max(0, Math.min(1, rng())) * 250);
  const baseBackoffMs = (input.retryIndex === 0 ? 1000 : 2000) + jitterMs;
  const requestedDelayMs =
    input.retryAfterSeconds !== null
      ? Math.max(baseBackoffMs, input.retryAfterSeconds * 1000)
      : baseBackoffMs;

  // Reserva margem mínima de 2500ms para executar a nova tentativa + commit
  const safetyBufferMs = 2500;
  if (input.retryAfterSeconds !== null && requestedDelayMs + safetyBufferMs >= input.remainingBudgetMs) {
    return {
      action: "defer_queue",
      delaySeconds: Math.max(1, Math.ceil(requestedDelayMs / 1000)),
      errorCode: input.errorCode,
    };
  }

  if (input.retryIndex < maxRetries) {
    if (requestedDelayMs + safetyBufferMs < input.remainingBudgetMs) {
      return {
        action: "retry_in_budget",
        delayMs: requestedDelayMs,
        errorCode: input.errorCode,
      };
    }

    return {
      action: "defer_queue",
      delaySeconds: Math.max(1, Math.ceil(requestedDelayMs / 1000)),
      errorCode: input.errorCode,
    };
  }

  return {
    action: "fail_run",
    openBreakerImmediately: false,
    errorCode: input.errorCode,
  };
}

export async function sleepWithAbort(
  ms: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (ms <= 0) {
    return !(signal?.aborted ?? false);
  }
  if (signal?.aborted) {
    return false;
  }

  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      resolve(false);
    };

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
