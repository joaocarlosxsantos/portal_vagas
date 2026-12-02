import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { assertSafeMigrationTarget } from "../../src/db/guard.ts";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(scriptDir, "../../drizzle");

async function ensureRolesAndSchema(client: Client): Promise<void> {
  const existingRolesRes = await client.query<{ rolname: string }>(
    "SELECT rolname FROM pg_roles WHERE rolname IN ('radardev_owner', 'radardev_app', 'radardev_sync')"
  );
  const existing = new Set(existingRolesRes.rows.map((r) => r.rolname));

  if (
    !existing.has("radardev_owner") ||
    !existing.has("radardev_app") ||
    !existing.has("radardev_sync")
  ) {
    const privRes = await client.query<{
      rolsuper: boolean;
      rolcreaterole: boolean;
      current_user: string;
    }>(
      "SELECT rolsuper, rolcreaterole, current_user FROM pg_roles WHERE rolname = current_user"
    );
    const current = privRes.rows[0];
    if (!current || (!current.rolsuper && !current.rolcreaterole)) {
      throw new Error(
        "Roles radardev_* ausentes e usuário de migração não possui permissão para criá-las."
      );
    }

    for (const roleName of ["radardev_owner", "radardev_app", "radardev_sync"]) {
      if (!existing.has(roleName)) {
        await client.query(
          `CREATE ROLE ${roleName} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT`
        );
      }
    }

    await client.query(`GRANT radardev_owner TO "${current.current_user}"`);
    await client.query(
      "CREATE SCHEMA IF NOT EXISTS drizzle AUTHORIZATION radardev_owner"
    );
    await client.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  }

  await client.query(
    "CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION radardev_owner"
  );
  await client.query("SET ROLE radardev_owner");
}

async function main(): Promise<void> {
  const { target, url, identity } = assertSafeMigrationTarget(process.env);
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
  });

  await client.connect();
  try {
    await ensureRolesAndSchema(client);
    const db = drizzle(client);
    await migrate(db, { migrationsFolder });
    console.log(
      JSON.stringify({
        ok: true,
        action: "db:migrate",
        target,
        host: identity.host,
        database: identity.database,
        role: identity.username,
      })
    );
  } finally {
    await client.query("RESET ROLE").catch(() => undefined);
    await client.end();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : "Erro desconhecido em db:migrate.";
  console.error(JSON.stringify({ ok: false, action: "db:migrate", error: message }));
  process.exitCode = 1;
});
