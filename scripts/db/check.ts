import { Client } from "pg";
import {
  assertSafeRuntimeTarget,
  assertSafeTestTarget,
} from "../../src/db/guard.ts";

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
  "user_job_actions",
  "users",
];

async function main(): Promise<void> {
  const useTest =
    process.env.DB_CHECK_TARGET === "test" || process.env.APP_ENV === "test";

  let url: string;
  if (useTest) {
    url = assertSafeTestTarget(process.env, "TEST_DATABASE_URL").url;
  } else {
    const devUrl = process.env.DATABASE_URL ?? "";
    assertSafeRuntimeTarget(devUrl, "app", process.env);
    url = devUrl;
  }

  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    const verRes = await client.query<{
      server_version: string;
      current_user: string;
      current_database: string;
    }>(
      "SELECT current_setting('server_version') AS server_version, current_user, current_database()"
    );

    const rolesRes = await client.query<{
      rolname: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcanlogin: boolean;
    }>(
      "SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname IN ('radardev_owner', 'radardev_app', 'radardev_sync') ORDER BY rolname"
    );

    const tablesRes = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'app' ORDER BY tablename"
    );

    const rlsRes = await client.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relname IN ('user_job_actions', 'profiles', 'documents') ORDER BY c.relname"
    );

    const indexCountRes = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_indexes WHERE schemaname = 'app'"
    );

    const foundTables = tablesRes.rows.map((r) => r.tablename);
    const missingTables = EXPECTED_TABLES.filter((t) => !foundTables.includes(t));
    const rlsEnabled =
      rlsRes.rows.length === 3 && rlsRes.rows.every((row) => row.relrowsecurity);
    const forceRlsEnabled =
      rlsRes.rows.length === 3 &&
      rlsRes.rows.every((row) => row.relforcerowsecurity);
    const safeRoles = rolesRes.rows.every(
      (role) => !role.rolsuper && !role.rolbypassrls && !role.rolcanlogin
    );

    const ok =
      missingTables.length === 0 &&
      rolesRes.rows.length === 3 &&
      safeRoles &&
      rlsEnabled &&
      forceRlsEnabled;

    console.log(
      JSON.stringify({
        ok,
        action: "db:check",
        serverVersion: verRes.rows[0]?.server_version ?? null,
        database: verRes.rows[0]?.current_database ?? null,
        role: verRes.rows[0]?.current_user ?? null,
        tablesCount: foundTables.length,
        missingTables,
        indexesCount: Number.parseInt(indexCountRes.rows[0]?.count ?? "0", 10),
        rolesValid: rolesRes.rows.length === 3 && safeRoles,
        rlsEnabled,
        forceRlsEnabled,
      })
    );

    if (!ok) {
      process.exitCode = 1;
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : "Erro desconhecido em db:check.";
  console.error(JSON.stringify({ ok: false, action: "db:check", error: message }));
  process.exitCode = 1;
});
