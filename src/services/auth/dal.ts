import "server-only";

import { sql } from "drizzle-orm";
import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import type { VerifiedSessionContext } from "../../db/contracts.ts";
import { ensureVerifiedAppPool } from "../../db/role-check.ts";
import {
  withUserTransaction,
  type UserTransactionDb,
} from "../../db/with-user-transaction.ts";
import { UnauthorizedError } from "../../lib/errors.ts";
import { resolveOptionalSession } from "./session.ts";
import { assertVerifiedSessionContext } from "./session-context.ts";

export interface DalOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
  session?: VerifiedSessionContext;
}

export async function requireSession(
  request: Request,
  options?: DalOptions
): Promise<VerifiedSessionContext> {
  const env = options?.env ?? process.env;
  const pool = options?.pool ?? getAppPool(env);
  await ensureVerifiedAppPool(pool);

  const session = await resolveOptionalSession(request, {
    pool,
    env,
    failOnAmbiguous: true,
  });

  if (!session) {
    throw new UnauthorizedError("Autenticação necessária ou sessão inválida.");
  }

  return assertVerifiedSessionContext(session);
}

export async function withAuthenticatedTransaction<T>(
  request: Request,
  callback: (
    tx: UserTransactionDb,
    context: VerifiedSessionContext
  ) => Promise<T>,
  options?: DalOptions
): Promise<T> {
  const env = options?.env ?? process.env;
  const pool = options?.pool ?? getAppPool(env);
  const context =
    options?.session !== undefined
      ? assertVerifiedSessionContext(options.session)
      : await requireSession(request, { pool, env });

  return withUserTransaction(
    context,
    async (tx) => {
      // Lock compartilhado serializa ação privada com revogação/logout concorrente.
      const recheck = await tx.execute(sql`
        SELECT s.id
        FROM app.sessions s
        JOIN app.users u ON u.id = s.user_id
        WHERE s.id = ${context.sessionId}::uuid
          AND s.user_id = ${context.userId}::uuid
          AND s.revoked_at IS NULL
          AND s.expires_at > clock_timestamp()
          AND s.last_seen_at > clock_timestamp() - interval '24 hours'
          AND u.active = true
        FOR SHARE OF s, u
      `);

      if ((recheck.rowCount ?? 0) !== 1) {
        throw new UnauthorizedError("Sessão expirada ou revogada.");
      }

      return callback(tx, context);
    },
    { pool }
  );
}

export async function withExternalUserTransaction<T>(
  userId: string,
  callback: (tx: UserTransactionDb) => Promise<T>,
  options?: Pick<DalOptions, "pool" | "env">
): Promise<T> {
  const env = options?.env ?? process.env;
  const pool = options?.pool ?? getAppPool(env);
  await ensureVerifiedAppPool(pool);

  return withUserTransaction(
    {
      userId,
      sessionId: userId,
      expiresAt: new Date(Date.now() + 60_000),
    },
    async (tx) => {
      const recheck = await tx.execute(sql`
        SELECT id
        FROM app.users
        WHERE id = ${userId}::uuid
          AND active = true
        FOR SHARE
      `);

      if ((recheck.rowCount ?? 0) !== 1) {
        throw new UnauthorizedError("Usuário inválido ou inativo.");
      }

      return callback(tx);
    },
    { pool }
  );
}
