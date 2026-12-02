import "server-only";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { ConfigError } from "../lib/errors.ts";
import { assertSafeRuntimeTarget } from "./guard.ts";
import * as schema from "./schema.ts";

export type AppDatabase = NodePgDatabase<typeof schema>;

let appPool: Pool | null = null;
let syncPool: Pool | null = null;

function createPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 20,
    connectionTimeoutMillis: 8000,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
}

export function getAppPool(source: NodeJS.ProcessEnv = process.env): Pool {
  if (appPool) {
    return appPool;
  }

  const url = source.DATABASE_URL;
  if (!url || url.trim().length === 0) {
    throw new ConfigError(
      ["DATABASE_URL"],
      "DATABASE_URL não configurada para acesso ao banco da aplicação."
    );
  }

  assertSafeRuntimeTarget(url, "app", source);
  appPool = createPool(url);
  return appPool;
}

export function getSyncPool(source: NodeJS.ProcessEnv = process.env): Pool {
  if (syncPool) {
    return syncPool;
  }

  const url = source.SYNC_DATABASE_URL;
  if (!url || url.trim().length === 0) {
    throw new ConfigError(
      ["SYNC_DATABASE_URL"],
      "SYNC_DATABASE_URL não configurada para acesso do worker de sincronização."
    );
  }

  assertSafeRuntimeTarget(url, "sync", source);
  syncPool = createPool(url);
  return syncPool;
}

export function getAppDb(source: NodeJS.ProcessEnv = process.env): AppDatabase {
  return drizzle(getAppPool(source), { schema });
}

export function getSyncDb(source: NodeJS.ProcessEnv = process.env): AppDatabase {
  return drizzle(getSyncPool(source), { schema });
}

export async function closeDbPools(): Promise<void> {
  const closing: Promise<void>[] = [];
  if (appPool) {
    const pool = appPool;
    appPool = null;
    closing.push(pool.end());
  }
  if (syncPool) {
    const pool = syncPool;
    syncPool = null;
    closing.push(pool.end());
  }
  await Promise.all(closing);
}
