import "server-only";
import { sql } from "drizzle-orm";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import type {
  SourceFreshnessDto,
  SourceFreshnessState,
} from "@/services/jobs/dto";

const SOURCE_LABELS: Record<string, string> = {
  gupy: "Gupy",
  jobgether: "Jobgether",
  greenhouse: "Greenhouse",
  lever: "Lever",
  workable: "Workable",
  ashby: "Ashby",
  remotive: "Remotive",
  weworkremotely: "We Work Remotely",
  remoteok: "RemoteOK",
  himalayas: "Himalayas",
  arbeitnow: "Arbeitnow",
  programathor: "ProgramaThor",
  github_issues_br: "GitHub Issues BR",
};

interface DbSourceRow extends Record<string, unknown> {
  id: string;
  key: string;
  enabled: boolean;
  ttl_seconds: number;
  last_success_at: Date | string | null;
  lock_until: Date | string | null;
}

function toDateOrNull(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatJobSourceLabel(key: string): string {
  return SOURCE_LABELS[key] ?? key;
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

export async function getDatabaseNow(tx: UserTransactionDb): Promise<Date> {
  const result = await tx.execute<{ db_now: Date | string }>(
    sql`SELECT now()::timestamptz AS db_now`
  );
  const raw = result.rows[0]?.db_now;
  return toDateOrNull(raw) ?? new Date();
}

export async function listSourceFreshness(
  tx: UserTransactionDb,
  asOf: Date
): Promise<SourceFreshnessDto[]> {
  const result = await tx.execute<DbSourceRow>(sql`
    SELECT
      id,
      key,
      enabled,
      ttl_seconds,
      last_success_at,
      lock_until
    FROM app.job_sources
    ORDER BY key ASC, scope_key ASC, tenant ASC
  `);

  return result.rows.map((row) => {
    const lastSuccessAt = toDateOrNull(row.last_success_at);
    const lockUntil = toDateOrNull(row.lock_until);
    const { state, expiresAt } = deriveSourceFreshnessState(
      {
        enabled: Boolean(row.enabled),
        ttlSeconds: Number(row.ttl_seconds),
        lastSuccessAt,
        lockUntil,
      },
      asOf
    );

    return {
      sourceId: row.id,
      key: row.key,
      lastSuccessAt: lastSuccessAt ? lastSuccessAt.toISOString() : null,
      expiresAt,
      state,
      // PR-07 introduces idempotent refresh enqueue; PR-06 never triggers HTTP or enqueue.
      canRequestRefresh: false,
    };
  });
}
