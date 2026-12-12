import "server-only";

import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { ensureVerifiedAppPool } from "../role-check.ts";

export const SESSION_ABSOLUTE_TTL_SECONDS = 7 * 24 * 60 * 60;
export const SESSION_IDLE_TTL_SECONDS = 24 * 60 * 60;
export const MAX_ACTIVE_SESSIONS_PER_USER = 5;

export interface ActiveSessionRow {
  sessionId: string;
  userId: string;
  userName: string;
  userEmail: string;
  expiresAt: Date;
  lastSeenAt: Date;
  dbNow: Date;
}

export async function createSessionAndEnforceLimit(
  pool: Pool,
  input: {
    userId: string;
    expectedPasswordHash: string;
    newTokenHash: string;
    previousTokenHash?: string | null;
  }
): Promise<ActiveSessionRow | null> {
  await ensureVerifiedAppPool(pool);

  const client = await pool.connect();
  try {
    await client.query(
      "BEGIN; SET LOCAL statement_timeout = '10000ms'; SET LOCAL lock_timeout = '8000ms'"
    );

    // Bloqueia linha do usuário para serializar criação/revogação de sessões
    // e confirmar que conta continua ativa com mesmo hash de senha.
    const userRes = await client.query<{
      id: string;
      name: string;
      email_normalized: string;
      password_hash: string;
      active: boolean;
    }>(
      `SELECT id, name, email_normalized, password_hash, active
       FROM app.users
       WHERE id = $1
       FOR UPDATE`,
      [input.userId]
    );

    const userRow = userRes.rows[0];
    if (
      !userRow ||
      !userRow.active ||
      userRow.password_hash !== input.expectedPasswordHash
    ) {
      await client.query("ROLLBACK");
      return null;
    }

    // Após adquirir FOR UPDATE, esta sentença única enxerga o snapshot atualizado
    // e revoga sessão anterior, insere a nova e poda excedentes acima de 5 em 1 RTT.
    const sessionRes = await client.query<{
      session_id: string;
      expires_at: Date;
      last_seen_at: Date;
      db_now: Date;
    }>(
      `WITH revoked_prev AS (
         UPDATE app.sessions
         SET revoked_at = clock_timestamp()
         WHERE user_id = $1::uuid
           AND token_hash = $3
           AND revoked_at IS NULL
         RETURNING id
       ),
       inserted_session AS (
         INSERT INTO app.sessions (user_id, token_hash, created_at, last_seen_at, expires_at)
         VALUES ($1::uuid, $2, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '7 days')
         RETURNING id, expires_at, last_seen_at, clock_timestamp() AS db_now
       ),
       ranked_active AS (
         SELECT s.id,
           ROW_NUMBER() OVER (ORDER BY s.created_at DESC, s.id DESC) AS rn
         FROM app.sessions s
         WHERE s.user_id = $1::uuid
           AND s.revoked_at IS NULL
           AND s.expires_at > clock_timestamp()
           AND s.last_seen_at > clock_timestamp() - interval '24 hours'
           AND NOT EXISTS (SELECT 1 FROM revoked_prev rp WHERE rp.id = s.id)
       ),
       pruned AS (
         UPDATE app.sessions s
         SET revoked_at = clock_timestamp()
         FROM ranked_active r
         WHERE s.id = r.id
           AND r.rn > ($4::integer - 1)
         RETURNING s.id
       )
       SELECT id AS session_id, expires_at, last_seen_at, db_now
       FROM inserted_session`,
      [
        input.userId,
        input.newTokenHash,
        input.previousTokenHash ?? null,
        MAX_ACTIVE_SESSIONS_PER_USER,
      ]
    );

    const sessionRow = sessionRes.rows[0];
    if (!sessionRow) {
      await client.query("ROLLBACK");
      return null;
    }

    await client.query("COMMIT");

    return {
      sessionId: sessionRow.session_id,
      userId: userRow.id,
      userName: userRow.name,
      userEmail: userRow.email_normalized,
      expiresAt: sessionRow.expires_at,
      lastSeenAt: sessionRow.last_seen_at,
      dbNow: sessionRow.db_now,
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback failure so original error propagates
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function validateAndTouchSession(
  pool: Pool,
  tokenHash: string
): Promise<ActiveSessionRow | null> {
  await ensureVerifiedAppPool(pool);

  const result = await pool.query<{
    session_id: string;
    user_id: string;
    user_name: string;
    user_email: string;
    expires_at: Date;
    last_seen_at: Date;
    db_now: Date;
  }>(
    `UPDATE app.sessions s
     SET last_seen_at = clock_timestamp()
     FROM app.users u
     WHERE s.user_id = u.id
       AND s.token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > clock_timestamp()
       AND s.last_seen_at > clock_timestamp() - interval '24 hours'
       AND u.active = true
     RETURNING
       s.id AS session_id,
       s.user_id,
       u.name AS user_name,
       u.email_normalized AS user_email,
       s.expires_at,
       s.last_seen_at,
       clock_timestamp() AS db_now`,
    [tokenHash]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    expiresAt: row.expires_at,
    lastSeenAt: row.last_seen_at,
    dbNow: row.db_now,
  };
}

export async function revokeSessionByTokenHash(
  pool: Pool,
  tokenHash: string
): Promise<boolean> {
  await ensureVerifiedAppPool(pool);

  const result = await pool.query<{ id: string }>(
    `UPDATE app.sessions
     SET revoked_at = clock_timestamp()
     WHERE token_hash = $1
       AND revoked_at IS NULL
     RETURNING id`,
    [tokenHash]
  );

  return (result.rowCount ?? 0) > 0;
}

export function getApiTokenRevocationMarkerToken(userId: string): string {
  return `api-token-revoked:${userId}`;
}

export function getApiTokenRevocationMarkerHash(userId: string): string {
  return createHash("sha256")
    .update(getApiTokenRevocationMarkerToken(userId), "utf8")
    .digest("hex");
}

export async function revokeExternalApiTokensForUser(
  pool: Pool,
  userId: string
): Promise<Date> {
  await ensureVerifiedAppPool(pool);

  const markerHash = getApiTokenRevocationMarkerHash(userId);
  const result = await pool.query<{ revoked_at: Date }>(
    `INSERT INTO app.sessions (user_id, token_hash, created_at, last_seen_at, expires_at, revoked_at)
     VALUES ($1::uuid, $2, clock_timestamp(), clock_timestamp(), clock_timestamp() + interval '100 years', clock_timestamp())
     ON CONFLICT (token_hash) DO UPDATE
     SET revoked_at = GREATEST(
           clock_timestamp(),
           COALESCE(app.sessions.revoked_at, to_timestamp(0)) + interval '1 second'
         ),
         last_seen_at = clock_timestamp(),
         expires_at = clock_timestamp() + interval '100 years'
     RETURNING revoked_at`,
    [userId, markerHash]
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Falha ao registrar revogação de tokens externos.");
  }

  return row.revoked_at;
}

export async function getExternalApiTokenClockState(
  pool: Pool,
  userId: string
): Promise<{ dbNow: Date; revokedAt: Date | null }> {
  await ensureVerifiedAppPool(pool);

  const markerHash = getApiTokenRevocationMarkerHash(userId);
  const result = await pool.query<{
    db_now: Date;
    revoked_at: Date | null;
  }>(
    `SELECT
       clock_timestamp() AS db_now,
       (
         SELECT revoked_at
         FROM app.sessions
         WHERE user_id = $1::uuid
           AND token_hash = $2
         LIMIT 1
       ) AS revoked_at`,
    [userId, markerHash]
  );

  const row = result.rows[0];
  if (!row) {
    throw new Error("Falha ao consultar relógio do banco para emissão de token.");
  }

  return {
    dbNow: row.db_now,
    revokedAt: row.revoked_at,
  };
}

export async function getExternalApiTokenRevokedAt(
  pool: Pool,
  userId: string
): Promise<Date | null> {
  const { revokedAt } = await getExternalApiTokenClockState(pool, userId);
  return revokedAt;
}
