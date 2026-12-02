import "server-only";

import type { Pool } from "pg";
import { ServiceUnavailableError } from "../lib/errors.ts";

const verifiedAppPools = new WeakMap<Pool, Promise<void>>();

interface RoleCheckRow {
  current_user: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
  is_owner_member: boolean;
  owns_app_table: boolean;
}

async function verifyPoolRole(pool: Pool): Promise<void> {
  const result = await pool.query<RoleCheckRow>(`
    SELECT
      current_user,
      r.rolsuper,
      r.rolbypassrls,
      COALESCE(
        (
          SELECT pg_has_role(r.oid, o.oid, 'MEMBER')
          FROM pg_roles o
          WHERE o.rolname = 'radardev_owner'
        ),
        false
      ) AS is_owner_member,
      EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'app'
          AND c.relkind IN ('r', 'p')
          AND (c.relowner = r.oid OR pg_has_role(r.oid, c.relowner, 'MEMBER'))
      ) AS owns_app_table
    FROM pg_roles r
    WHERE r.rolname = current_user
  `);

  const row = result.rows[0];
  if (
    !row ||
    row.rolsuper ||
    row.rolbypassrls ||
    row.is_owner_member ||
    row.owns_app_table
  ) {
    console.error("[db] unsafe_app_role", {
      hasRow: Boolean(row),
      rolsuper: Boolean(row?.rolsuper),
      rolbypassrls: Boolean(row?.rolbypassrls),
      isOwnerMember: Boolean(row?.is_owner_member),
      ownsAppTable: Boolean(row?.owns_app_table),
    });
    throw new ServiceUnavailableError(
      "Conexão de banco não atende aos requisitos de privilégio mínimo."
    );
  }
}

export async function ensureVerifiedAppPool(pool: Pool): Promise<void> {
  let checkPromise = verifiedAppPools.get(pool);
  if (!checkPromise) {
    checkPromise = verifyPoolRole(pool).catch((error) => {
      verifiedAppPools.delete(pool);
      if (error instanceof ServiceUnavailableError) {
        throw error;
      }
      console.error("[db] role_check_failed", {
        code:
          error && typeof error === "object" && "code" in error
            ? String((error as { code?: unknown }).code ?? "unknown")
            : "unknown",
      });
      throw new ServiceUnavailableError(
        "Serviço temporariamente indisponível.",
        error
      );
    });
    verifiedAppPools.set(pool, checkPromise);
  }

  await checkPromise;
}
