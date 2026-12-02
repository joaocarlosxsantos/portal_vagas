import "server-only";

import type { Pool } from "pg";
import { ensureVerifiedAppPool } from "../role-check.ts";

export interface UserAuthRecord {
  id: string;
  name: string;
  emailNormalized: string;
  passwordHash: string;
  active: boolean;
}

export async function findUserByNormalizedEmail(
  pool: Pool,
  emailNormalized: string
): Promise<UserAuthRecord | null> {
  await ensureVerifiedAppPool(pool);

  const result = await pool.query<{
    id: string;
    name: string;
    email_normalized: string;
    password_hash: string;
    active: boolean;
  }>(
    `SELECT id, name, email_normalized, password_hash, active
     FROM app.users
     WHERE email_normalized = $1
     LIMIT 1`,
    [emailNormalized]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    name: row.name,
    emailNormalized: row.email_normalized,
    passwordHash: row.password_hash,
    active: row.active,
  };
}

export async function insertUserIfAbsent(
  pool: Pool,
  input: {
    name: string;
    emailNormalized: string;
    passwordHash: string;
  }
): Promise<boolean> {
  await ensureVerifiedAppPool(pool);

  const result = await pool.query<{ id: string }>(
    `INSERT INTO app.users (name, email_normalized, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email_normalized) DO NOTHING
     RETURNING id`,
    [input.name, input.emailNormalized, input.passwordHash]
  );

  return (result.rowCount ?? 0) > 0;
}
