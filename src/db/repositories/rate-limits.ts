import "server-only";

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { ensureVerifiedAppPool } from "../role-check.ts";

export const HASH_SLOT_BUCKET_TYPE = "hash_slot";
export const HASH_SLOT_WINDOW_START = "1970-01-01T00:00:00.000Z";
export const HASH_SLOT_RELEASED_EXPIRES_AT = "1970-01-01T00:00:01.000Z";

export const HASH_SLOT_KEY_HASHES: readonly [string, string] = [
  createHash("sha256").update("radardev:hash-slot:1").digest("hex"),
  createHash("sha256").update("radardev:hash-slot:2").digest("hex"),
];

export interface RateLimitBucketSpec {
  bucketType: string;
  keyHash: string;
  windowSeconds: number;
  limit: number;
}

export interface RateLimitConsumptionResult {
  allowed: boolean;
  maxRetryAfterSeconds: number;
  counts: Array<{
    bucketType: string;
    count: number;
    limit: number;
    retryAfterSeconds: number;
  }>;
}

export type HashSlotClaimResult =
  | {
      claimed: true;
      keyHash: string;
      generation: number;
      expiresAt: Date;
    }
  | {
      claimed: false;
      retryAfterSeconds: number;
    };

export async function consumeBucketsAtomic(
  pool: Pool,
  specs: readonly RateLimitBucketSpec[]
): Promise<RateLimitConsumptionResult> {
  await ensureVerifiedAppPool(pool);

  if (specs.length === 0) {
    return { allowed: true, maxRetryAfterSeconds: 1, counts: [] };
  }

  // Ordem estável para evitar deadlocks entre requisições concorrentes.
  const ordered = [...specs].sort((a, b) => {
    const typeCmp = a.bucketType.localeCompare(b.bucketType);
    if (typeCmp !== 0) return typeCmp;
    const keyCmp = a.keyHash.localeCompare(b.keyHash);
    if (keyCmp !== 0) return keyCmp;
    return a.windowSeconds - b.windowSeconds;
  });

  // Executa todas as atualizações de cota em uma única sentença SQL atômica (1 RTT),
  // mantendo locks por microssegundos e commitando consumo mesmo quando resultado é 429.
  const ctes: string[] = [];
  const selects: string[] = [];
  const params: unknown[] = [];

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const spec = ordered[idx]!;
    const base = idx * 4;
    const pType = `$${base + 1}`;
    const pHash = `$${base + 2}`;
    const pWin = `$${base + 3}`;
    const pLim = `$${base + 4}`;
    params.push(spec.bucketType, spec.keyHash, spec.windowSeconds, spec.limit);

    ctes.push(
      `b${idx} AS (
        INSERT INTO app.rate_limit_buckets (bucket_type, key_hash, window_start, count, expires_at)
        VALUES (
          ${pType},
          ${pHash},
          to_timestamp(floor(extract(epoch from clock_timestamp()) / ${pWin}::double precision) * ${pWin}::double precision),
          1,
          to_timestamp(floor(extract(epoch from clock_timestamp()) / ${pWin}::double precision) * ${pWin}::double precision) + make_interval(secs => ${pWin}::integer)
        )
        ON CONFLICT (bucket_type, key_hash, window_start)
        DO UPDATE SET
          count = LEAST(app.rate_limit_buckets.count + 1, ${pLim}::integer + 1)
        RETURNING
          ${idx}::integer AS idx,
          bucket_type,
          count,
          GREATEST(1, CEIL(extract(epoch from (expires_at - clock_timestamp())))::integer) AS retry_after_seconds
      )`
    );
    selects.push(`SELECT idx, bucket_type, count, retry_after_seconds FROM b${idx}`);
  }

  const queryText = `WITH ${ctes.join(",\n")} ${selects.join(" UNION ALL ")} ORDER BY idx`;

  const res = await pool.query<{
    idx: number;
    bucket_type: string;
    count: number;
    retry_after_seconds: number;
  }>(queryText, params);

  const counts: RateLimitConsumptionResult["counts"] = [];
  let allowed = true;
  let maxRetryAfterSeconds = 1;

  for (const row of res.rows) {
    const spec = ordered[row.idx]!;
    counts.push({
      bucketType: row.bucket_type,
      count: row.count,
      limit: spec.limit,
      retryAfterSeconds: row.retry_after_seconds,
    });

    if (row.count > spec.limit) {
      allowed = false;
      if (row.retry_after_seconds > maxRetryAfterSeconds) {
        maxRetryAfterSeconds = row.retry_after_seconds;
      }
    }
  }

  return {
    allowed,
    maxRetryAfterSeconds,
    counts,
  };
}

export async function ensureHashSlots(pool: Pool): Promise<void> {
  await ensureVerifiedAppPool(pool);

  await pool.query(
    `INSERT INTO app.rate_limit_buckets (bucket_type, key_hash, window_start, count, expires_at)
     VALUES
       ($1, $2, $4::timestamptz, 0, $5::timestamptz),
       ($1, $3, $4::timestamptz, 0, $5::timestamptz)
     ON CONFLICT (bucket_type, key_hash, window_start) DO NOTHING`,
    [
      HASH_SLOT_BUCKET_TYPE,
      HASH_SLOT_KEY_HASHES[0],
      HASH_SLOT_KEY_HASHES[1],
      HASH_SLOT_WINDOW_START,
      HASH_SLOT_RELEASED_EXPIRES_AT,
    ]
  );
}

export async function claimHashSlot(
  pool: Pool,
  leaseSeconds: number = 60
): Promise<HashSlotClaimResult> {
  await ensureHashSlots(pool);

  const claimRes = await pool.query<{
    key_hash: string;
    generation: number;
    expires_at: Date;
  }>(
    `WITH candidate AS (
       SELECT key_hash
       FROM app.rate_limit_buckets
       WHERE bucket_type = $1
         AND window_start = $2::timestamptz
         AND key_hash = ANY($3::char(64)[])
         AND expires_at <= clock_timestamp()
       ORDER BY key_hash
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     UPDATE app.rate_limit_buckets b
     SET
       count = b.count + 1,
       expires_at = clock_timestamp() + make_interval(secs => $4::integer)
     FROM candidate c
     WHERE b.bucket_type = $1
       AND b.window_start = $2::timestamptz
       AND b.key_hash = c.key_hash
     RETURNING b.key_hash, b.count AS generation, b.expires_at`,
    [
      HASH_SLOT_BUCKET_TYPE,
      HASH_SLOT_WINDOW_START,
      [...HASH_SLOT_KEY_HASHES],
      leaseSeconds,
    ]
  );

  const row = claimRes.rows[0];
  if (row) {
    return {
      claimed: true,
      keyHash: row.key_hash,
      generation: row.generation,
      expiresAt: row.expires_at,
    };
  }

  const waitRes = await pool.query<{ retry_after: number }>(
    `SELECT GREATEST(
       1,
       LEAST(
         60,
         COALESCE(CEIL(extract(epoch from (MIN(expires_at) - clock_timestamp())))::integer, 1)
       )
     ) AS retry_after
     FROM app.rate_limit_buckets
     WHERE bucket_type = $1
       AND window_start = $2::timestamptz
       AND key_hash = ANY($3::char(64)[])`,
    [
      HASH_SLOT_BUCKET_TYPE,
      HASH_SLOT_WINDOW_START,
      [...HASH_SLOT_KEY_HASHES],
    ]
  );

  return {
    claimed: false,
    retryAfterSeconds: waitRes.rows[0]?.retry_after ?? 1,
  };
}

export async function renewHashSlot(
  pool: Pool,
  keyHash: string,
  generation: number,
  leaseSeconds: number = 60
): Promise<boolean> {
  await ensureVerifiedAppPool(pool);

  const res = await pool.query<{ key_hash: string }>(
    `UPDATE app.rate_limit_buckets
     SET expires_at = clock_timestamp() + make_interval(secs => $4::integer)
     WHERE bucket_type = $1
       AND key_hash = $2
       AND window_start = $3::timestamptz
       AND count = $5
       AND expires_at > clock_timestamp()
     RETURNING key_hash`,
    [
      HASH_SLOT_BUCKET_TYPE,
      keyHash,
      HASH_SLOT_WINDOW_START,
      leaseSeconds,
      generation,
    ]
  );

  return (res.rowCount ?? 0) === 1;
}

export async function releaseHashSlot(
  pool: Pool,
  keyHash: string,
  generation: number
): Promise<boolean> {
  await ensureVerifiedAppPool(pool);

  const res = await pool.query<{ key_hash: string }>(
    `UPDATE app.rate_limit_buckets
     SET expires_at = $4::timestamptz
     WHERE bucket_type = $1
       AND key_hash = $2
       AND window_start = $3::timestamptz
       AND count = $5
     RETURNING key_hash`,
    [
      HASH_SLOT_BUCKET_TYPE,
      keyHash,
      HASH_SLOT_WINDOW_START,
      HASH_SLOT_RELEASED_EXPIRES_AT,
      generation,
    ]
  );

  return (res.rowCount ?? 0) === 1;
}

export async function cleanupExpiredRateLimitBuckets(pool: Pool): Promise<number> {
  await ensureVerifiedAppPool(pool);

  const res = await pool.query(
    `DELETE FROM app.rate_limit_buckets
     WHERE bucket_type <> $1
       AND expires_at < clock_timestamp() - interval '24 hours'`,
    [HASH_SLOT_BUCKET_TYPE]
  );

  return res.rowCount ?? 0;
}
