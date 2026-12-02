import "server-only";

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { ensureVerifiedSyncPool } from "@/db/role-check";
import {
  SYNC_LEASE_TTL_SECONDS,
} from "@/services/sync/schemas";

export const SYNC_SLOT_BUCKET_TYPE = "sync_slot";
export const SYNC_SLOT_WINDOW_START = "1970-01-01T00:00:00.000Z";
export const SYNC_SLOT_RELEASED_EXPIRES_AT = "1970-01-01T00:00:01.000Z";

export const SYNC_SLOT_KEY_HASHES: readonly [string, string] = [
  createHash("sha256").update("radardev:sync-slot:1").digest("hex"),
  createHash("sha256").update("radardev:sync-slot:2").digest("hex"),
];

export type SyncSlotClaimResult =
  | {
      claimed: true;
      keyHash: string;
      generation: number;
      expiresAt: Date;
    }
  | {
      claimed: false;
    };

export async function ensureSyncSlots(syncPool: Pool): Promise<void> {
  await ensureVerifiedSyncPool(syncPool);

  await syncPool.query(
    `INSERT INTO app.rate_limit_buckets (bucket_type, key_hash, window_start, count, expires_at)
     VALUES
       ($1, $2, $4::timestamptz, 0, $5::timestamptz),
       ($1, $3, $4::timestamptz, 0, $5::timestamptz)
     ON CONFLICT (bucket_type, key_hash, window_start) DO NOTHING`,
    [
      SYNC_SLOT_BUCKET_TYPE,
      SYNC_SLOT_KEY_HASHES[0],
      SYNC_SLOT_KEY_HASHES[1],
      SYNC_SLOT_WINDOW_START,
      SYNC_SLOT_RELEASED_EXPIRES_AT,
    ]
  );
}

export async function claimSyncSlot(
  syncPool: Pool,
  leaseSeconds: number = SYNC_LEASE_TTL_SECONDS
): Promise<SyncSlotClaimResult> {
  await ensureSyncSlots(syncPool);

  const claimRes = await syncPool.query<{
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
      SYNC_SLOT_BUCKET_TYPE,
      SYNC_SLOT_WINDOW_START,
      [...SYNC_SLOT_KEY_HASHES],
      leaseSeconds,
    ]
  );

  const row = claimRes.rows[0];
  if (!row) {
    return { claimed: false };
  }

  return {
    claimed: true,
    keyHash: row.key_hash,
    generation: row.generation,
    expiresAt: row.expires_at,
  };
}

export async function renewSyncSlot(
  syncPool: Pool,
  keyHash: string,
  generation: number,
  leaseSeconds: number = SYNC_LEASE_TTL_SECONDS
): Promise<boolean> {
  await ensureVerifiedSyncPool(syncPool);

  const res = await syncPool.query<{ key_hash: string }>(
    `UPDATE app.rate_limit_buckets
     SET expires_at = clock_timestamp() + make_interval(secs => $4::integer)
     WHERE bucket_type = $1
       AND key_hash = $2
       AND window_start = $3::timestamptz
       AND count = $5
       AND expires_at > clock_timestamp()
     RETURNING key_hash`,
    [
      SYNC_SLOT_BUCKET_TYPE,
      keyHash,
      SYNC_SLOT_WINDOW_START,
      leaseSeconds,
      generation,
    ]
  );

  return (res.rowCount ?? 0) === 1;
}

export async function releaseSyncSlot(
  syncPool: Pool,
  keyHash: string,
  generation: number
): Promise<boolean> {
  await ensureVerifiedSyncPool(syncPool);

  const res = await syncPool.query<{ key_hash: string }>(
    `UPDATE app.rate_limit_buckets
     SET expires_at = $4::timestamptz
     WHERE bucket_type = $1
       AND key_hash = $2
       AND window_start = $3::timestamptz
       AND count = $5
     RETURNING key_hash`,
    [
      SYNC_SLOT_BUCKET_TYPE,
      keyHash,
      SYNC_SLOT_WINDOW_START,
      SYNC_SLOT_RELEASED_EXPIRES_AT,
      generation,
    ]
  );

  return (res.rowCount ?? 0) === 1;
}
