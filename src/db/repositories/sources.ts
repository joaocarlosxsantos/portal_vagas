import "server-only";
import { sql } from "drizzle-orm";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import {
  formatJobSourceLabel,
  SOURCE_LABELS,
} from "@/lib/client/jobs-format";
import type {
  SourceFreshnessDto,
  SourceFreshnessState,
} from "@/services/jobs/dto";

export { formatJobSourceLabel, SOURCE_LABELS };

interface DbSourceWithNowRow extends Record<string, unknown> {
  db_now_exact: string;
  id: string | null;
  key: string | null;
  enabled: boolean | null;
  ttl_seconds: number | null;
  last_success_at: Date | string | null;
  next_refresh_at: Date | string | null;
  lock_until: Date | string | null;
  breaker_state: "closed" | "open" | "half_open" | null;
  breaker_until: Date | string | null;
  within_stale_window: boolean | null;
}

function toDateOrNull(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function deriveSourceFreshnessState(
  row: {
    enabled: boolean;
    ttlSeconds: number;
    lastSuccessAt: Date | null;
    lockUntil: Date | null;
  },
  asOf: Date
): { state: SourceFreshnessState; expiresAt: string | null } {
  const expiresDate = row.lastSuccessAt
    ? new Date(row.lastSuccessAt.getTime() + row.ttlSeconds * 1000)
    : null;
  const expiresAt = expiresDate ? expiresDate.toISOString() : null;

  if (row.lockUntil && row.lockUntil.getTime() > asOf.getTime()) {
    return { state: "refreshing", expiresAt };
  }

  if (!row.enabled) {
    return { state: "disabled", expiresAt };
  }

  if (!expiresDate) {
    return { state: "unavailable", expiresAt: null };
  }

  if (expiresDate.getTime() > asOf.getTime()) {
    return { state: "fresh", expiresAt };
  }

  return { state: "stale", expiresAt };
}

export async function getDatabaseNowExact(
  tx: UserTransactionDb
): Promise<string> {
  const result = await tx.execute<{ db_now_exact: string }>(sql`
    SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS db_now_exact
  `);
  return result.rows[0]?.db_now_exact ?? new Date().toISOString();
}

export async function listSourceFreshnessWithDbNow(
  tx: UserTransactionDb,
  overrideAsOfExact?: string | null,
  options?: { syncEnabled?: boolean }
): Promise<{
  asOf: Date;
  asOfExact: string;
  sourceFreshness: SourceFreshnessDto[];
  staleEligibleSourceIds: string[];
  rows: Array<{
    sourceId: string;
    key: string;
    enabled: boolean;
    withinStaleWindow: boolean;
  }>;
}> {
  const refTimestampSql = overrideAsOfExact
    ? sql`${overrideAsOfExact}::timestamptz`
    : sql`now()::timestamptz`;

  const result = await tx.execute<DbSourceWithNowRow>(sql`
    WITH ts AS (
      SELECT
        ${refTimestampSql} AS ref_ts,
        to_char((${refTimestampSql}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS db_now_exact
    )
    SELECT
      ts.db_now_exact,
      s.id,
      s.key,
      s.enabled,
      s.ttl_seconds,
      s.last_success_at,
      s.next_refresh_at,
      s.lock_until,
      s.breaker_state,
      s.breaker_until,
      (s.last_success_at IS NULL OR s.last_success_at >= ts.ref_ts - interval '7 days') AS within_stale_window
    FROM ts
    LEFT JOIN app.job_sources s ON true
    ORDER BY s.key ASC, s.scope_key ASC, s.tenant ASC
  `);

  const asOfExact =
    overrideAsOfExact ??
    result.rows[0]?.db_now_exact ??
    new Date().toISOString();
  const asOf = new Date(asOfExact);

  const sourceFreshness: SourceFreshnessDto[] = [];
  const staleEligibleSourceIds: string[] = [];
  const rows: Array<{
    sourceId: string;
    key: string;
    enabled: boolean;
    withinStaleWindow: boolean;
  }> = [];

  const syncEnabled = Boolean(options?.syncEnabled);

  for (const row of result.rows) {
    if (!row.id || !row.key) {
      continue;
    }

    const enabled = Boolean(row.enabled);
    const lastSuccessAt = toDateOrNull(row.last_success_at);
    const nextRefreshAt = toDateOrNull(row.next_refresh_at);
    const lockUntil = toDateOrNull(row.lock_until);
    const breakerUntil = toDateOrNull(row.breaker_until);
    const { state, expiresAt } = deriveSourceFreshnessState(
      {
        enabled,
        ttlSeconds: Number(row.ttl_seconds ?? 7200),
        lastSuccessAt,
        lockUntil,
      },
      asOf
    );

    const isBreakerOpen =
      row.breaker_state === "open" &&
      breakerUntil !== null &&
      breakerUntil.getTime() > asOf.getTime();
    const isFreshByNextRefresh =
      nextRefreshAt !== null && nextRefreshAt.getTime() > asOf.getTime();
    const canRequestRefresh =
      syncEnabled &&
      enabled &&
      state !== "fresh" &&
      state !== "refreshing" &&
      !isFreshByNextRefresh &&
      !isBreakerOpen;

    if (canRequestRefresh) {
      staleEligibleSourceIds.push(row.id);
    }

    rows.push({
      sourceId: row.id,
      key: row.key,
      enabled,
      withinStaleWindow: Boolean(row.within_stale_window),
    });

    sourceFreshness.push({
      sourceId: row.id,
      key: row.key,
      lastSuccessAt: lastSuccessAt ? lastSuccessAt.toISOString() : null,
      expiresAt,
      state,
      canRequestRefresh,
    });
  }

  return {
    asOf,
    asOfExact,
    sourceFreshness,
    staleEligibleSourceIds,
    rows,
  };
}

export async function listSourceFreshness(
  tx: UserTransactionDb,
  asOfExact: string
): Promise<SourceFreshnessDto[]> {
  const { sourceFreshness } = await listSourceFreshnessWithDbNow(tx, asOfExact);
  return sourceFreshness;
}
