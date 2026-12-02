import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { ValidationError } from "../lib/errors.ts";
import { assertValidAuthenticatedContext } from "../services/auth/session-context.ts";
import { getAppPool } from "./client.ts";
import type { AuthenticatedSessionContext } from "./contracts.ts";
import * as schema from "./schema.ts";

export type UserTransactionDb = NodePgDatabase<typeof schema>;

const activeUserTxStorage = new AsyncLocalStorage<{ userId: string }>();

export async function withUserTransaction<T>(
  authenticatedContext: AuthenticatedSessionContext,
  callback: (tx: UserTransactionDb) => Promise<T>,
  options?: { pool?: Pool }
): Promise<T> {
  const existingTx = activeUserTxStorage.getStore();
  if (existingTx) {
    throw new ValidationError(
      "Chamadas aninhadas a withUserTransaction são proibidas para evitar troca de contexto."
    );
  }

  const validContext = assertValidAuthenticatedContext(authenticatedContext);
  const pool = options?.pool ?? getAppPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [
      validContext.userId,
    ]);
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '2000ms'");

    const txDb = drizzle(client, { schema });
    const result = await activeUserTxStorage.run(
      { userId: validContext.userId },
      () => callback(txDb)
    );

    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback failure so the original error propagates
    }
    throw error;
  } finally {
    client.release();
  }
}
