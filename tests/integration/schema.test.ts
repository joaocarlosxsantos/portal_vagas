import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";
import { FIXTURE_JOBS, FIXTURE_JOB_SOURCES, FIXTURE_USERS } from "@/db/fixtures";
import { TIER1_JOB_SOURCE_KEYS } from "@/db/contracts";

const EXPECTED_TABLES = [
  "documents",
  "ingest_receipts",
  "job_source_listings",
  "job_sources",
  "jobs",
  "profiles",
  "rate_limit_buckets",
  "sessions",
  "sync_runs",
  "user_ai_credentials",
  "user_job_actions",
  "users",
];

let appClient: Client;
let migratorClient: Client;

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appClient = new Client({ connectionString: appTarget.url, connectionTimeoutMillis: 5000 });
  migratorClient = new Client({ connectionString: migTarget.url, connectionTimeoutMillis: 5000 });
  await appClient.connect();
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");
});

afterAll(async () => {
  await appClient?.end();
  await migratorClient?.end();
});

describe("QA02-A: schema, índices, roles e fixtures sintéticas", () => {
  it("possui as 12 tabelas esperadas no schema app e não cria signup_invites", async () => {
    const res = await appClient.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'app' ORDER BY tablename"
    );
    const tables = res.rows.map((r) => r.tablename);
    expect(tables).toEqual(EXPECTED_TABLES);
    expect(tables).not.toContain("signup_invites");
  });

  it("possui índices GIN (search_document e stack_tags) e B-tree parciais esperados", async () => {
    const res = await appClient.query<{ indexname: string; indexdef: string }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'app' ORDER BY indexname"
    );
    const byName = new Map(res.rows.map((r) => [r.indexname, r.indexdef]));

    expect(byName.get("jobs_search_document_gin_idx")).toContain("USING gin");
    expect(byName.get("jobs_stack_tags_gin_idx")).toContain("USING gin");
    expect(byName.get("jobs_active_published_idx")).toContain("WHERE (is_active = true)");
    expect(byName.get("jobs_active_contract_published_idx")).toContain("contract_type");
    expect(byName.get("jobs_active_work_mode_published_idx")).toContain("work_mode");
    expect(byName.get("jobs_active_seniority_published_idx")).toContain("seniority");
    expect(byName.get("sync_runs_active_source_scope_uidx")).toContain("CREATE UNIQUE INDEX");
    expect(byName.get("ingest_receipts_source_run_batch_uidx")).toContain("CREATE UNIQUE INDEX");
  });

  it("possui roles sem superuser/bypassrls e FORCE ROW LEVEL SECURITY em user_job_actions", async () => {
    const rolesRes = await appClient.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
    }>(
      "SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname IN ('radardev_owner', 'radardev_app', 'radardev_sync') ORDER BY rolname"
    );

    expect(rolesRes.rows).toHaveLength(3);
    for (const row of rolesRes.rows) {
      expect(row.rolsuper).toBe(false);
      expect(row.rolbypassrls).toBe(false);
      expect(row.rolcanlogin).toBe(false);
    }

    const rlsRes = await appClient.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      "SELECT c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relname = 'user_job_actions'"
    );
    expect(rlsRes.rows[0]).toEqual({
      relrowsecurity: true,
      relforcerowsecurity: true,
    });
  });

  it("contém os 2 usuários sintéticos, 13 fontes Tier 1 desabilitadas e 12 vagas sem inventar unknown", async () => {
    const sourcesRes = await appClient.query<{
      key: string;
      enabled: boolean;
      permission_status: string;
    }>(
      "SELECT key, enabled, permission_status FROM app.job_sources WHERE id = ANY($1::uuid[]) ORDER BY key",
      [FIXTURE_JOB_SOURCES.map((source) => source.id)]
    );

    expect(sourcesRes.rows).toHaveLength(13);
    expect(sourcesRes.rows.map((r) => r.key).sort()).toEqual(
      [...TIER1_JOB_SOURCE_KEYS].sort()
    );
    expect(sourcesRes.rows.every((r) => r.enabled === false)).toBe(true);
    expect(
      sourcesRes.rows.every((r) => r.permission_status === "owner_approved")
    ).toBe(true);

    const jobsRes = await appClient.query<{
      count: string;
      unknown_contract: string;
      inactive_count: string;
      null_published: string;
    }>(`
      SELECT
        count(*)::text AS count,
        count(*) FILTER (WHERE contract_type = 'unknown')::text AS unknown_contract,
        count(*) FILTER (WHERE is_active = false)::text AS inactive_count,
        count(*) FILTER (WHERE published_at IS NULL)::text AS null_published
      FROM app.jobs
    `);
    expect(Number(jobsRes.rows[0]?.count)).toBeGreaterThanOrEqual(12);
    expect(Number(jobsRes.rows[0]?.unknown_contract)).toBeGreaterThanOrEqual(1);
    expect(Number(jobsRes.rows[0]?.inactive_count)).toBeGreaterThanOrEqual(1);
    expect(Number(jobsRes.rows[0]?.null_published)).toBeGreaterThanOrEqual(1);

    const usersRes = await appClient.query<{ email_normalized: string }>(
      "SELECT email_normalized FROM app.users WHERE email_normalized LIKE '%@example.invalid' ORDER BY email_normalized"
    );
    expect(usersRes.rows.map((r) => r.email_normalized)).toEqual(
      FIXTURE_USERS.map((u) => u.emailNormalized).sort()
    );
  });

  it("dispara trigger de updated_at ao atualizar registro e rejeita dados inválidos via CHECK", async () => {
    const userId = FIXTURE_USERS[0].id;
    const beforeRes = await appClient.query<{ updated_at: Date }>(
      "SELECT updated_at FROM app.users WHERE id = $1",
      [userId]
    );
    const before = beforeRes.rows[0]!.updated_at;

    await new Promise((resolve) => setTimeout(resolve, 25));
    await appClient.query(
      "UPDATE app.users SET name = name WHERE id = $1",
      [userId]
    );

    const afterRes = await appClient.query<{ updated_at: Date }>(
      "SELECT updated_at FROM app.users WHERE id = $1",
      [userId]
    );
    expect(afterRes.rows[0]!.updated_at.getTime()).toBeGreaterThan(before.getTime());

    // Salário inválido (min > max) deve ser rejeitado pela constraint CHECK
    await expect(
      migratorClient.query(
        `INSERT INTO app.jobs (primary_source_id, canonical_url, title, salary_min, salary_max, currency, salary_period, content_hash)
         VALUES ($1, 'https://example.invalid/jobs/bad-salary', 'Vaga Inválida', 9000, 5000, 'BRL', 'month', $2)`,
        [FIXTURE_JOB_SOURCES[0]!.id, "9".repeat(64)]
      )
    ).rejects.toThrow();

    // URL não HTTPS deve ser rejeitada
    await expect(
      migratorClient.query(
        `INSERT INTO app.jobs (primary_source_id, canonical_url, title, content_hash)
         VALUES ($1, 'http://example.invalid/jobs/insecure', 'Vaga HTTP', $2)`,
        [FIXTURE_JOB_SOURCES[0]!.id, "8".repeat(64)]
      )
    ).rejects.toThrow();

    expect(FIXTURE_JOBS.length).toBe(12);
  });
});
