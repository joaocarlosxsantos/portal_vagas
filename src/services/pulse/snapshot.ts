import "server-only";

import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { SOURCE_CATALOG } from "@/adapters/catalog";
import { getAppDb, type AppDatabase } from "@/db/client";

export interface PulseHealthSnapshot {
  dbOk: boolean;
  latencyMs: number;
}

export interface PulseKpiSnapshot {
  key: string;
  label: string;
  value: number;
  format?: "number" | "percent" | "ms" | "bytes";
  hint?: string;
}

export interface PulseUsersSnapshot {
  total: number;
  today: number;
  last7d: number;
  last30d: number;
  active7d?: number;
  active30d?: number;
  dailyNew30d: Array<{ day: string; count: number }>;
  growthTimeline: Array<{ day: string; newUsers: number; totalUsers: number }>;
}

export interface PulseUserListItemSnapshot {
  id: string;
  name: string;
  email?: string;
  statusKey?: string;
  statusLabel?: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PulseUserListSnapshot {
  items: PulseUserListItemSnapshot[];
  limit: number;
  truncated: boolean;
  loadError: boolean;
}

export interface PulseAdoptionSnapshot {
  key: string;
  label: string;
  value: number;
  tone?: "default" | "ok" | "warn" | "danger";
}

export interface PulseSeriesPointSnapshot {
  day: string;
  value: number;
}

export interface PulseSeriesSnapshot {
  key: string;
  title: string;
  subtitle?: string;
  unit?: string;
  points: PulseSeriesPointSnapshot[];
}

export interface PulseBreakdownItemSnapshot {
  label: string;
  count: number;
}

export interface PulseBreakdownSnapshot {
  key: string;
  title: string;
  subtitle?: string;
  items: PulseBreakdownItemSnapshot[];
}

export interface PulseProductSnapshotV1 {
  schemaVersion: 1;
  generatedAt: string;
  health: PulseHealthSnapshot;
  kpis?: PulseKpiSnapshot[];
  users?: PulseUsersSnapshot;
  userList?: PulseUserListSnapshot;
  adoption?: PulseAdoptionSnapshot[];
  series?: PulseSeriesSnapshot[];
  breakdowns?: PulseBreakdownSnapshot[];
}

const USER_LIST_LIMIT = 200;
const MIN_REPORT_SECRET_LENGTH = 32;
const DAY_MS = 24 * 60 * 60 * 1000;
const SERIES_DAYS = 30;
const SOURCE_BREAKDOWN_LIMIT = 8;

const WORK_MODE_LABELS: Readonly<Record<string, string>> = {
  remote: "Remoto",
  hybrid: "Híbrido",
  onsite: "Presencial",
  unknown: "Não informado",
};

const SENIORITY_LABELS: Readonly<Record<string, string>> = {
  intern: "Estágio",
  trainee: "Trainee",
  junior: "Júnior",
  mid: "Pleno",
  senior: "Sênior",
  lead: "Liderança",
  unknown: "Não informado",
};

export function isAuthorizedPulseSnapshotRequest(
  request: Request,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const secret = env.PULSE_REPORT_SECRET ?? "";
  if (secret.length < MIN_REPORT_SECRET_LENGTH) {
    return false;
  }

  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (token.length === 0) {
    return false;
  }

  const tokenBuffer = Buffer.from(token, "utf8");
  const secretBuffer = Buffer.from(secret, "utf8");
  if (tokenBuffer.length !== secretBuffer.length) {
    return false;
  }

  return timingSafeEqual(tokenBuffer, secretBuffer);
}

function toUtcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime())
    ? new Date(0).toISOString()
    : parsed.toISOString();
}

function toNonNegativeInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }
  return Math.trunc(num);
}

function buildZeroFilled30d(
  todayUtc: Date,
  countsByDay: ReadonlyMap<string, number>
): Array<{ day: string; value: number }> {
  const result: Array<{ day: string; value: number }> = [];
  for (let offset = SERIES_DAYS - 1; offset >= 0; offset -= 1) {
    const day = toUtcDayKey(addUtcDays(todayUtc, -offset));
    result.push({
      day,
      value: countsByDay.get(day) ?? 0,
    });
  }
  return result;
}

function buildDailyNew30d(
  todayUtc: Date,
  countsByDay: ReadonlyMap<string, number>
): Array<{ day: string; count: number }> {
  return buildZeroFilled30d(todayUtc, countsByDay).map((point) => ({
    day: point.day,
    count: point.value,
  }));
}

function toCountsByDay(rows: unknown[]): Map<string, number> {
  const countsByDay = new Map<string, number>();
  for (const rawRow of rows) {
    const row = rawRow as Record<string, unknown>;
    const day = typeof row.day === "string" ? row.day : "";
    if (!day) continue;
    countsByDay.set(day, toNonNegativeInt(row.count));
  }
  return countsByDay;
}

function toBreakdownItems(
  rows: unknown[],
  labels: Readonly<Record<string, string>>
): PulseBreakdownItemSnapshot[] {
  const countsByKey = new Map<string, number>();
  for (const rawRow of rows) {
    const row = rawRow as Record<string, unknown>;
    const key = typeof row.key === "string" && row.key in labels ? row.key : "unknown";
    countsByKey.set(key, (countsByKey.get(key) ?? 0) + toNonNegativeInt(row.count));
  }
  return Object.keys(labels).map((key) => ({
    label: labels[key] ?? "Não informado",
    count: countsByKey.get(key) ?? 0,
  }));
}

function buildGrowthTimeline(
  todayUtc: Date,
  timelineMinDay: Date,
  baseline: number,
  countsByDay: ReadonlyMap<string, number>,
  earliestRowDay: string | null
): Array<{ day: string; newUsers: number; totalUsers: number }> {
  if (baseline === 0 && earliestRowDay === null) {
    return [];
  }

  let startDay = timelineMinDay;
  if (baseline === 0 && earliestRowDay !== null) {
    const parsedEarliest = new Date(`${earliestRowDay}T00:00:00.000Z`);
    if (
      !Number.isNaN(parsedEarliest.getTime()) &&
      parsedEarliest.getTime() > timelineMinDay.getTime()
    ) {
      startDay = parsedEarliest;
    }
  }

  const totalDays = Math.min(
    365,
    Math.max(
      1,
      Math.floor((todayUtc.getTime() - startDay.getTime()) / DAY_MS) + 1
    )
  );

  const timeline: Array<{ day: string; newUsers: number; totalUsers: number }> =
    [];
  let runningTotal = baseline;

  for (let i = 0; i < totalDays; i += 1) {
    const day = toUtcDayKey(addUtcDays(startDay, i));
    const newUsers = countsByDay.get(day) ?? 0;
    runningTotal += newUsers;
    timeline.push({
      day,
      newUsers,
      totalUsers: runningTotal,
    });
  }

  return timeline;
}

export interface BuildPulseSnapshotOptions {
  db?: AppDatabase;
  now?: Date;
}

export async function buildPulseSnapshot(
  options: BuildPulseSnapshotOptions = {}
): Promise<PulseProductSnapshotV1> {
  const db = options.db ?? getAppDb();
  const now = options.now ?? new Date();
  const generatedAt = now.toISOString();

  const pingStart = performance.now();
  let dbOk = false;
  try {
    await db.execute(sql`SELECT 1`);
    dbOk = true;
  } catch {
    dbOk = false;
  }
  const latencyMs = Math.max(0, Math.round(performance.now() - pingStart));

  if (!dbOk) {
    return {
      schemaVersion: 1,
      generatedAt,
      health: { dbOk: false, latencyMs },
      userList: {
        items: [],
        limit: USER_LIST_LIMIT,
        truncated: false,
        loadError: true,
      },
    };
  }

  const todayUtc = startOfUtcDay(now);
  const timelineMinDay = addUtcDays(todayUtc, -364);
  const timelineMinIso = timelineMinDay.toISOString();

  let users: PulseUsersSnapshot | undefined;
  try {
    const countsResult = await db.execute(sql`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC'))::int AS today,
        count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS last7d,
        count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS last30d
      FROM app.users
    `);
    const countsRow = (countsResult.rows[0] ?? {}) as Record<string, unknown>;

    const baselineResult = await db.execute(sql`
      SELECT count(*)::int AS baseline
      FROM app.users
      WHERE created_at < ${timelineMinIso}::timestamptz
    `);
    const baselineRow = (baselineResult.rows[0] ?? {}) as Record<
      string,
      unknown
    >;
    const baseline = toNonNegativeInt(baselineRow.baseline);

    const dailyResult = await db.execute(sql`
      SELECT
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        count(*)::int AS count
      FROM app.users
      WHERE created_at >= ${timelineMinIso}::timestamptz
      GROUP BY 1
      ORDER BY 1 ASC
    `);

    const countsByDay = new Map<string, number>();
    let earliestRowDay: string | null = null;
    for (const rawRow of dailyResult.rows) {
      const row = rawRow as Record<string, unknown>;
      const day = typeof row.day === "string" ? row.day : "";
      if (!day) continue;
      if (earliestRowDay === null) {
        earliestRowDay = day;
      }
      countsByDay.set(day, toNonNegativeInt(row.count));
    }

    let active7d: number | undefined;
    let active30d: number | undefined;
    try {
      const activityResult = await db.execute(sql`
        SELECT
          count(DISTINCT user_id) FILTER (WHERE last_seen_at >= now() - interval '7 days')::int AS active7d,
          count(DISTINCT user_id) FILTER (WHERE last_seen_at >= now() - interval '30 days')::int AS active30d
        FROM app.sessions
      `);
      const activityRow = (activityResult.rows[0] ?? {}) as Record<
        string,
        unknown
      >;
      active7d = toNonNegativeInt(activityRow.active7d);
      active30d = toNonNegativeInt(activityRow.active30d);
    } catch {
      // Sessões indisponíveis: métricas de atividade permanecem opcionais
    }

    users = {
      total: toNonNegativeInt(countsRow.total),
      today: toNonNegativeInt(countsRow.today),
      last7d: toNonNegativeInt(countsRow.last7d),
      last30d: toNonNegativeInt(countsRow.last30d),
      ...(active7d !== undefined ? { active7d } : {}),
      ...(active30d !== undefined ? { active30d } : {}),
      dailyNew30d: buildDailyNew30d(todayUtc, countsByDay),
      growthTimeline: buildGrowthTimeline(
        todayUtc,
        timelineMinDay,
        baseline,
        countsByDay,
        earliestRowDay
      ),
    };
  } catch {
    users = undefined;
  }

  let userList: PulseUserListSnapshot;
  try {
    const listResult = await db.execute(sql`
      SELECT
        u.id,
        u.name,
        u.email_normalized AS "emailNormalized",
        u.active,
        u.created_at AS "createdAt",
        MAX(s.last_seen_at) AS "lastLoginAt"
      FROM app.users u
      LEFT JOIN app.sessions s ON s.user_id = u.id
      GROUP BY u.id, u.name, u.email_normalized, u.active, u.created_at
      ORDER BY u.created_at DESC
      LIMIT ${USER_LIST_LIMIT + 1}
    `);

    const rows = listResult.rows as Array<Record<string, unknown>>;
    const truncated = rows.length > USER_LIST_LIMIT;
    const items: PulseUserListItemSnapshot[] = rows
      .slice(0, USER_LIST_LIMIT)
      .map((row) => {
        const active = Boolean(row.active);
        const item: PulseUserListItemSnapshot = {
          id: String(row.id),
          name: String(row.name ?? "").slice(0, 200) || "Usuário",
          statusKey: active ? "active" : "inactive",
          statusLabel: active ? "Ativo" : "Inativo",
          createdAt: toIsoString(row.createdAt),
          lastLoginAt:
            row.lastLoginAt !== null && row.lastLoginAt !== undefined
              ? toIsoString(row.lastLoginAt)
              : null,
        };
        if (typeof row.emailNormalized === "string" && row.emailNormalized) {
          item.email = row.emailNormalized.slice(0, 254);
        }
        return item;
      });

    userList = {
      items,
      limit: USER_LIST_LIMIT,
      truncated,
      loadError: false,
    };
  } catch {
    userList = {
      items: [],
      limit: USER_LIST_LIMIT,
      truncated: false,
      loadError: true,
    };
  }

  let kpis: PulseKpiSnapshot[] | undefined;
  try {
    const kpiResult = await db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM app.jobs WHERE is_active = true) AS jobs_active,
        (SELECT count(*)::int FROM app.jobs) AS jobs_total,
        (SELECT count(*)::int FROM app.job_sources WHERE enabled = true) AS sources_enabled,
        (SELECT count(*)::int FROM app.user_job_actions) AS job_actions_total,
        (SELECT count(*)::int FROM app.user_job_actions WHERE application_status <> 'none' OR apply_clicked_at IS NOT NULL) AS applications_tracked
    `);
    const kpiRow = (kpiResult.rows[0] ?? {}) as Record<string, unknown>;
    kpis = [
      {
        key: "jobs_active",
        label: "Vagas ativas",
        value: toNonNegativeInt(kpiRow.jobs_active),
        format: "number",
      },
      {
        key: "jobs_total",
        label: "Vagas cadastradas",
        value: toNonNegativeInt(kpiRow.jobs_total),
        format: "number",
      },
      {
        key: "sources_enabled",
        label: "Fontes ativas",
        value: toNonNegativeInt(kpiRow.sources_enabled),
        format: "number",
      },
      {
        key: "applications_tracked",
        label: "Candidaturas registradas",
        value: toNonNegativeInt(kpiRow.applications_tracked),
        format: "number",
      },
      {
        key: "job_actions_total",
        label: "Ações em vagas",
        value: toNonNegativeInt(kpiRow.job_actions_total),
        format: "number",
      },
    ];
  } catch {
    kpis = undefined;
  }

  let adoption: PulseAdoptionSnapshot[] | undefined;
  try {
    const adoptionResult = await db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM app.job_sources WHERE enabled = true) AS sources_enabled,
        (SELECT count(*)::int FROM app.profiles WHERE headline <> '' OR summary <> '' OR jsonb_array_length(skills) > 0 OR jsonb_array_length(experiences) > 0) AS profiles_filled,
        (SELECT count(*)::int FROM app.documents) AS documents_created,
        (SELECT count(*)::int FROM app.user_ai_credentials) AS ai_credentials_configured,
        (SELECT count(*)::int FROM app.user_job_actions WHERE saved_at IS NOT NULL) AS saved_jobs
    `);
    const adoptionRow = (adoptionResult.rows[0] ?? {}) as Record<
      string,
      unknown
    >;
    adoption = [
      {
        key: "sources_enabled",
        label: "Fontes habilitadas",
        value: toNonNegativeInt(adoptionRow.sources_enabled),
        tone: "ok",
      },
      {
        key: "profiles_filled",
        label: "Perfis preenchidos",
        value: toNonNegativeInt(adoptionRow.profiles_filled),
        tone: "default",
      },
      {
        key: "documents_created",
        label: "Documentos e currículos",
        value: toNonNegativeInt(adoptionRow.documents_created),
        tone: "default",
      },
      {
        key: "ai_credentials_configured",
        label: "Credenciais IA configuradas",
        value: toNonNegativeInt(adoptionRow.ai_credentials_configured),
        tone: "default",
      },
      {
        key: "saved_jobs",
        label: "Vagas salvas",
        value: toNonNegativeInt(adoptionRow.saved_jobs),
        tone: "ok",
      },
    ];
  } catch {
    adoption = undefined;
  }

  const seriesWindowIso = addUtcDays(todayUtc, -(SERIES_DAYS - 1)).toISOString();

  const series: PulseSeriesSnapshot[] = [];
  try {
    const jobsDailyResult = await db.execute(sql`
      SELECT
        to_char(first_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        count(*)::int AS count
      FROM app.jobs
      WHERE first_seen_at >= ${seriesWindowIso}::timestamptz
      GROUP BY 1
    `);
    series.push({
      key: "jobs_daily_30d",
      title: "Vagas coletadas por dia",
      subtitle: "Vagas com primeira coleta no dia (UTC)",
      unit: "vagas",
      points: buildZeroFilled30d(todayUtc, toCountsByDay(jobsDailyResult.rows)),
    });
  } catch {
    // Série de vagas indisponível: omitida do snapshot
  }

  try {
    // Conta eventos reais por dia: salvar, clicar em candidatar e mudar status.
    const actionsDailyResult = await db.execute(sql`
      SELECT
        to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        count(*)::int AS count
      FROM (
        SELECT saved_at AS ts FROM app.user_job_actions
        WHERE saved_at >= ${seriesWindowIso}::timestamptz
        UNION ALL
        SELECT apply_clicked_at AS ts FROM app.user_job_actions
        WHERE apply_clicked_at >= ${seriesWindowIso}::timestamptz
        UNION ALL
        SELECT status_updated_at AS ts FROM app.user_job_actions
        WHERE status_updated_at >= ${seriesWindowIso}::timestamptz
          AND application_status <> 'none'
      ) AS events
      GROUP BY 1
    `);
    series.push({
      key: "job_actions_daily_30d",
      title: "Ações em vagas por dia",
      subtitle: "Salvar, clicar em candidatar e mudar status (UTC)",
      unit: "ações",
      points: buildZeroFilled30d(todayUtc, toCountsByDay(actionsDailyResult.rows)),
    });
  } catch {
    // Série de ações indisponível: omitida do snapshot
  }

  const breakdowns: PulseBreakdownSnapshot[] = [];
  try {
    const workModeResult = await db.execute(sql`
      SELECT work_mode::text AS key, count(*)::int AS count
      FROM app.jobs
      WHERE is_active = true
      GROUP BY 1
    `);
    breakdowns.push({
      key: "jobs_by_work_mode",
      title: "Vagas por modalidade",
      subtitle: "Vagas ativas",
      items: toBreakdownItems(workModeResult.rows, WORK_MODE_LABELS),
    });
  } catch {
    // Quebra por modalidade indisponível: omitida do snapshot
  }

  try {
    const seniorityResult = await db.execute(sql`
      SELECT seniority::text AS key, count(*)::int AS count
      FROM app.jobs
      WHERE is_active = true
      GROUP BY 1
    `);
    breakdowns.push({
      key: "jobs_by_seniority",
      title: "Vagas por senioridade",
      subtitle: "Vagas ativas",
      items: toBreakdownItems(seniorityResult.rows, SENIORITY_LABELS),
    });
  } catch {
    // Quebra por senioridade indisponível: omitida do snapshot
  }

  try {
    const sourceResult = await db.execute(sql`
      SELECT s.key AS key, count(*)::int AS count
      FROM app.jobs j
      JOIN app.job_sources s ON s.id = j.primary_source_id
      WHERE j.is_active = true
      GROUP BY s.key
      ORDER BY count DESC, s.key ASC
      LIMIT ${SOURCE_BREAKDOWN_LIMIT}
    `);
    breakdowns.push({
      key: "jobs_by_source",
      title: "Vagas por fonte",
      subtitle: "Top fontes por vagas ativas",
      items: (sourceResult.rows as Array<Record<string, unknown>>).slice(0, SOURCE_BREAKDOWN_LIMIT).map((row) => {
        const key = String(row.key ?? "");
        const entry = Object.prototype.hasOwnProperty.call(SOURCE_CATALOG, key)
          ? (SOURCE_CATALOG as Record<string, { label?: string }>)[key]
          : undefined;
        return {
          label: (entry?.label ?? key).slice(0, 200) || "Fonte",
          count: toNonNegativeInt(row.count),
        };
      }),
    });
  } catch {
    // Quebra por fonte indisponível: omitida do snapshot
  }

  const snapshot: PulseProductSnapshotV1 = {
    schemaVersion: 1,
    generatedAt,
    health: {
      dbOk: true,
      latencyMs,
    },
    ...(kpis !== undefined ? { kpis } : {}),
    ...(users !== undefined ? { users } : {}),
    userList,
    ...(adoption !== undefined ? { adoption } : {}),
    ...(series.length > 0 ? { series } : {}),
    ...(breakdowns.length > 0 ? { breakdowns } : {}),
  };

  return snapshot;
}
