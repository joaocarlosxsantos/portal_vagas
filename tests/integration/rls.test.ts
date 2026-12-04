import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { assertSafeTestTarget } from "@/db/guard";
import { FIXTURE_JOBS, FIXTURE_JOB_SOURCES, FIXTURE_USERS } from "@/db/fixtures";
import { userJobActions } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";

let appPool: Pool;
let syncPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];
const scratchJobId = FIXTURE_JOBS[5]!.id;

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "44444444-4444-4444-8444-444444444401",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const syncTarget = assertSafeTestTarget(process.env, "TEST_SYNC_DATABASE_URL");

  // max: 1 força reutilização da mesma conexão física para provar isolamento de pool
  appPool = new Pool({
    connectionString: appTarget.url,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
  syncPool = new Pool({
    connectionString: syncTarget.url,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  await appPool?.end();
  await syncPool?.end();
});

describe("QA02-B & QA02-C: isolamento RLS, privilégios mínimos e segurança de pool", () => {
  it("conexão app real não possui superuser nem BYPASSRLS e bloqueia DDL/TRUNCATE/sync_runs", async () => {
    const roleCheck = await appPool.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
      is_owner_member: boolean;
    }>(`
      SELECT
        current_user,
        r.rolsuper,
        r.rolbypassrls,
        pg_has_role(current_user, 'radardev_owner', 'MEMBER') AS is_owner_member
      FROM pg_roles r
      WHERE r.rolname = current_user
    `);
    expect(roleCheck.rows[0]).toMatchObject({
      rolsuper: false,
      rolbypassrls: false,
      is_owner_member: false,
    });

    await expect(appPool.query("SELECT * FROM app.sync_runs")).rejects.toThrow();
    await expect(appPool.query("SELECT * FROM app.ingest_receipts")).rejects.toThrow();
    await expect(appPool.query("TRUNCATE TABLE app.user_job_actions")).rejects.toThrow();
    await expect(
      appPool.query("ALTER TABLE app.user_job_actions DISABLE ROW LEVEL SECURITY")
    ).rejects.toThrow();
  });

  it("conexão app sem app.user_id lê zero ações e falha INSERT", async () => {
    const rows = await appPool.query("SELECT * FROM app.user_job_actions");
    expect(rows.rows).toHaveLength(0);

    await expect(
      appPool.query(
        "INSERT INTO app.user_job_actions (user_id, job_id) VALUES ($1, $2)",
        [userA.id, scratchJobId]
      )
    ).rejects.toThrow();
  });

  it("contexto A lê/grava apenas A e falha ao tentar inserir/alterar owner para B", async () => {
    const rowsA = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => tx.select().from(userJobActions),
      { pool: appPool }
    );
    expect(rowsA.length).toBeGreaterThanOrEqual(2);
    expect(rowsA.every((r) => r.userId === userA.id)).toBe(true);

    // Tentativa de inserir ação para usuário B dentro da transação de A deve falhar por RLS
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) =>
          tx.insert(userJobActions).values({
            userId: userB.id,
            jobId: scratchJobId,
          }),
        { pool: appPool }
      )
    ).rejects.toThrow();

    // Tentativa de alterar owner de uma ação de A para B deve falhar por RLS
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) =>
          tx
            .update(userJobActions)
            .set({ userId: userB.id })
            .where(eq(userJobActions.userId, userA.id)),
        { pool: appPool }
      )
    ).rejects.toThrow();
  });

  it("sync não lê tabelas privadas (users, sessions, user_job_actions)", async () => {
    await expect(syncPool.query("SELECT * FROM app.users")).rejects.toThrow();
    await expect(syncPool.query("SELECT * FROM app.sessions")).rejects.toThrow();
    await expect(syncPool.query("SELECT * FROM app.user_job_actions")).rejects.toThrow();

    const sources = await syncPool.query(
      "SELECT count(*)::int AS total FROM app.job_sources WHERE id = ANY($1::uuid[])",
      [FIXTURE_JOB_SOURCES.map((source) => source.id)]
    );
    expect(sources.rows[0]?.total).toBe(FIXTURE_JOB_SOURCES.length);
  });

  it("sequência A -> B -> sem contexto na mesma conexão não vaza app.user_id e rollback desfaz escrita", async () => {
    const seenA = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => tx.select().from(userJobActions),
      { pool: appPool }
    );
    expect(seenA.every((r) => r.userId === userA.id)).toBe(true);

    const seenB = await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => tx.select().from(userJobActions),
      { pool: appPool }
    );
    expect(seenB.every((r) => r.userId === userB.id)).toBe(true);

    // Sem contexto na mesma conexão reutilizada (pool max=1): current_user_id() é NULL e 0 ações visíveis
    const leaked = await appPool.query<{
      uid: string | null;
      visible_count: number;
    }>(
      "SELECT app.current_user_id()::text AS uid, (SELECT count(*)::int FROM app.user_job_actions) AS visible_count"
    );
    expect(leaked.rows[0]).toEqual({ uid: null, visible_count: 0 });

    // Rollback em erro dentro do callback não deixa escrita parcial
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) => {
          await tx.insert(userJobActions).values({
            userId: userA.id,
            jobId: scratchJobId,
            applicationStatus: "opened",
          });
          throw new Error("falha-simulada-apos-insert");
        },
        { pool: appPool }
      )
    ).rejects.toThrow("falha-simulada-apos-insert");

    const afterRollback = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) =>
        tx
          .select()
          .from(userJobActions)
          .where(eq(userJobActions.jobId, scratchJobId)),
      { pool: appPool }
    );
    expect(afterRollback).toHaveLength(0);

    // Proíbe chamadas aninhadas
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async () =>
          withUserTransaction(
            makeCtx(userB.id),
            async () => "unreachable",
            { pool: appPool }
          ),
        { pool: appPool }
      )
    ).rejects.toThrow(/aninhadas/);
  });

  it("duas transações simultâneas com contextos A e B mantêm isolamento estrito", async () => {
    const concurrentPool = new Pool({
      connectionString: assertSafeTestTarget(process.env, "TEST_DATABASE_URL").url,
      max: 2,
      connectionTimeoutMillis: 5000,
    });

    try {
      const [resA, resB] = await Promise.all([
        withUserTransaction(
          makeCtx(userA.id),
          async (tx) => {
            await new Promise((r) => setTimeout(r, 40));
            return tx.select().from(userJobActions);
          },
          { pool: concurrentPool }
        ),
        withUserTransaction(
          makeCtx(userB.id),
          async (tx) => {
            await new Promise((r) => setTimeout(r, 20));
            return tx.select().from(userJobActions);
          },
          { pool: concurrentPool }
        ),
      ]);

      expect(resA.every((r) => r.userId === userA.id)).toBe(true);
      expect(resB.every((r) => r.userId === userB.id)).toBe(true);
    } finally {
      await concurrentPool.end();
    }
  });
});
