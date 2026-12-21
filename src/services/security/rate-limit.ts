import "server-only";

import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import {
  consumeBucketsAtomic,
  type RateLimitBucketSpec,
  type RateLimitConsumptionResult,
} from "../../db/repositories/rate-limits.ts";
import { getSecurityEnv } from "../../lib/env.ts";
import { RateLimitError, ServiceUnavailableError } from "../../lib/errors.ts";
import { isDatabaseUnavailableError } from "../../lib/http/error-response.ts";

export function hashRateLimitKey(
  bucketType: string,
  rawKey: string,
  secret: string
): string {
  return createHmac("sha256", secret)
    .update(`${bucketType}:${rawKey}`)
    .digest("hex");
}

function buildBucket(
  bucketType: string,
  rawKey: string,
  windowSeconds: number,
  limit: number,
  secret: string
): RateLimitBucketSpec {
  return {
    bucketType,
    keyHash: hashRateLimitKey(bucketType, rawKey, secret),
    windowSeconds,
    limit,
  };
}

async function enforceBuckets(
  pool: Pool,
  specs: readonly RateLimitBucketSpec[]
): Promise<RateLimitConsumptionResult> {
  let result: RateLimitConsumptionResult;
  try {
    result = await consumeBucketsAtomic(pool, specs);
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

  if (!result.allowed) {
    throw new RateLimitError(result.maxRetryAfterSeconds);
  }

  return result;
}

export interface RateLimitRuntimeOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function enforceRegisterRateLimits(
  input: { clientIp: string; normalizedEmail: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket("register_ip", input.clientIp, 3600, 3, secret),
    buildBucket("register_email", input.normalizedEmail, 3600, 3, secret),
  ]);
}

export async function enforceLoginRateLimits(
  input: { clientIp: string; normalizedEmail: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "login_email_ip",
      `${input.normalizedEmail}\0${input.clientIp}`,
      900,
      5,
      secret
    ),
    buildBucket("login_email", input.normalizedEmail, 3600, 20, secret),
    buildBucket("login_ip", input.clientIp, 900, 50, secret),
  ]);
}

export async function enforceCsrfRateLimit(
  input: { clientIp: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket("csrf_ip", input.clientIp, 60, 60, secret),
  ]);
}

export const AUTHENTICATED_USER_READ_LIMIT = 240;

export async function enforceAuthenticatedUserRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket("auth_user", input.userId, 60, 60, secret),
  ]);
}

export async function enforceAuthenticatedUserReadRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "auth_user_read",
      input.userId,
      60,
      AUTHENTICATED_USER_READ_LIMIT,
      secret
    ),
  ]);
}

export const SOURCE_REFRESH_COOLDOWN_SECONDS = 60;

export async function enforceSourceRefreshRateLimit(
  input: { userId: string; sourceId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket("source_refresh_user", input.userId, 60, 1, secret),
    buildBucket(
      "source_refresh_source",
      input.sourceId,
      SOURCE_REFRESH_COOLDOWN_SECONDS,
      1,
      secret
    ),
  ]);
}

export const DATA_EXPORT_RATE_LIMIT = 5;
export const DATA_EXPORT_WINDOW_SECONDS = 900;

export async function enforceDataExportRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "data_export_user",
      input.userId,
      DATA_EXPORT_WINDOW_SECONDS,
      DATA_EXPORT_RATE_LIMIT,
      secret
    ),
  ]);
}

export const DATA_DELETE_RATE_LIMIT = 5;
export const DATA_DELETE_WINDOW_SECONDS = 900;

export async function enforceDataDeleteRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "data_delete_user",
      input.userId,
      DATA_DELETE_WINDOW_SECONDS,
      DATA_DELETE_RATE_LIMIT,
      secret
    ),
  ]);
}

export const AI_CREDENTIALS_RATE_LIMIT = 20;
export const AI_CREDENTIALS_WINDOW_SECONDS = 900;

export async function enforceAiCredentialsRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "ai_credentials_user",
      input.userId,
      AI_CREDENTIALS_WINDOW_SECONDS,
      AI_CREDENTIALS_RATE_LIMIT,
      secret
    ),
  ]);
}

export const AI_IMPROVE_RATE_LIMIT = 10;
export const AI_IMPROVE_WINDOW_SECONDS = 900;

export async function enforceAiImproveRateLimit(
  input: { userId: string },
  options?: RateLimitRuntimeOptions
): Promise<RateLimitConsumptionResult> {
  const env = options?.env ?? process.env;
  const secret = getSecurityEnv(env).RATE_LIMIT_HMAC_SECRET;
  const pool = options?.pool ?? getAppPool(env);

  return enforceBuckets(pool, [
    buildBucket(
      "ai_improve_user",
      input.userId,
      AI_IMPROVE_WINDOW_SECONDS,
      AI_IMPROVE_RATE_LIMIT,
      secret
    ),
  ]);
}
