import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import { getProfileByUserId, upsertProfile } from "@/db/repositories/profiles";
import { profiles } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

let appPool: Pool;
let syncPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "44444444-4444-4444-8444-444444444402",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const syncTarget = assertSafeTestTarget(process.env, "TEST_SYNC_DATABASE_URL");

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
  if (appPool) {
    await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => tx.delete(profiles).where(eq(profiles.userId, userA.id)),
      { pool: appPool }
    ).catch(() => undefined);
    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => tx.delete(profiles).where(eq(profiles.userId, userB.id)),
      { pool: appPool }
    ).catch(() => undefined);
  }
  await appPool?.end();
  await syncPool?.end();
});

describe("T1: isolamento RLS em app.profiles", () => {
  it("conexão app sem app.user_id lê zero perfis e falha INSERT", async () => {
    const rows = await appPool.query("SELECT * FROM app.profiles");
    expect(rows.rows).toHaveLength(0);

    await expect(
      appPool.query(
        "INSERT INTO app.profiles (user_id, headline) VALUES ($1, $2)",
        [userA.id, "Sem contexto"]
      )
    ).rejects.toThrow();
  });

  it("usuário A lê e altera apenas seu perfil e nunca lê ou altera o perfil de B", async () => {
    const savedA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        upsertProfile(tx, userA.id, {
          ...EMPTY_PROFILE,
          headline: "Perfil A",
          summary: "Resumo privado do usuário A.",
        }),
      { pool: appPool }
    );
    expect(savedA.headline).toBe("Perfil A");

    const savedB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) =>
        upsertProfile(tx, userB.id, {
          ...EMPTY_PROFILE,
          headline: "Perfil B",
          summary: "Resumo privado do usuário B.",
        }),
      { pool: appPool }
    );
    expect(savedB.headline).toBe("Perfil B");

    // Usuário A tentando ler explicitamente o perfil de B recebe perfil vazio (0 linhas)
    const readBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => getProfileByUserId(tx, userB.id),
      { pool: appPool }
    );
    expect(readBAsA.updatedAt).toBeNull();
    expect(readBAsA.headline).toBe("");

    // Usuário A tentando inserir/alterar perfil de B falha por RLS
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) =>
          tx.insert(profiles).values({
            userId: userB.id,
            headline: "Invasão",
          }),
        { pool: appPool }
      )
    ).rejects.toThrow();

    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) =>
          tx
            .update(profiles)
            .set({ userId: userB.id })
            .where(eq(profiles.userId, userA.id)),
        { pool: appPool }
      )
    ).rejects.toThrow();

    // Usuário A tentando atualizar diretamente a linha de B afeta 0 linhas
    const updatedBAsA = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) =>
        tx
          .update(profiles)
          .set({ headline: "Alterado por A" })
          .where(eq(profiles.userId, userB.id))
          .returning(),
      { pool: appPool }
    );
    expect(updatedBAsA).toHaveLength(0);

    // Perfil de B permanece intacto
    const readBAsB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) => getProfileByUserId(tx, userB.id),
      { pool: appPool }
    );
    expect(readBAsB.headline).toBe("Perfil B");
  });

  it("sync não possui acesso a app.profiles e reutilização de conexão não vaza contexto", async () => {
    await expect(syncPool.query("SELECT * FROM app.profiles")).rejects.toThrow();

    const leaked = await appPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM app.profiles"
    );
    expect(leaked.rows[0]?.count).toBe(0);
  });
});
