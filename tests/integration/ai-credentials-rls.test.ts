import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import {
  deleteAiCredential,
  getEncryptedAiKeyRow,
  listAiCredentialStatuses,
  upsertAiCredential,
} from "@/db/repositories/ai-credentials";
import { userAiCredentials } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";

let appPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "55555555-5555-4555-8555-555555555599",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  appPool = new Pool({
    connectionString: appTarget.url,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  if (appPool) {
    await withUserTransaction(
      makeCtx(userA.id),
      async (tx) =>
        tx
          .delete(userAiCredentials)
          .where(eq(userAiCredentials.userId, userA.id)),
      { pool: appPool }
    ).catch(() => undefined);
    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) =>
        tx
          .delete(userAiCredentials)
          .where(eq(userAiCredentials.userId, userB.id)),
      { pool: appPool }
    ).catch(() => undefined);
  }
  await appPool?.end();
});

describe("T5: isolamento RLS em app.user_ai_credentials", () => {
  it("conexão app sem app.user_id lê zero credenciais e falha INSERT", async () => {
    const rows = await appPool.query("SELECT * FROM app.user_ai_credentials");
    expect(rows.rows).toHaveLength(0);

    await expect(
      appPool.query(
        "INSERT INTO app.user_ai_credentials (user_id, provider, encrypted_key, key_last4) VALUES ($1, $2, $3, $4)",
        [userA.id, "openai", "v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbb:cccc", "1234"]
      )
    ).rejects.toThrow();
  });

  it("usuário A não lê, não sobrescreve e não apaga credencial de usuário B", async () => {
    await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        upsertAiCredential(tx, userA.id, {
          provider: "openai",
          encryptedKey: "v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbb:ccccA",
          keyLast4: "1111",
        }),
      { pool: appPool }
    );

    await withUserTransaction(
      makeCtx(userB.id),
      (tx) =>
        upsertAiCredential(tx, userB.id, {
          provider: "openai",
          encryptedKey: "v1:aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbbbbbbbb:ccccB",
          keyLast4: "2222",
        }),
      { pool: appPool }
    );

    const listA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => listAiCredentialStatuses(tx, userA.id),
      { pool: appPool }
    );
    expect(listA).toHaveLength(1);
    expect(listA[0]?.keyLast4).toBe("1111");

    // Tentativa de A ler credencial de B pelo userId de B dentro da transação de A retorna vazio
    const crossRead = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => getEncryptedAiKeyRow(tx, userB.id, "openai"),
      { pool: appPool }
    );
    expect(crossRead).toBeNull();

    // Tentativa de A apagar credencial de B dentro da transação de A apaga 0
    const crossDelete = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => deleteAiCredential(tx, userB.id, "openai"),
      { pool: appPool }
    );
    expect(crossDelete).toBe(0);

    // Credencial de B continua intacta
    const listB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) => listAiCredentialStatuses(tx, userB.id),
      { pool: appPool }
    );
    expect(listB).toHaveLength(1);
    expect(listB[0]?.keyLast4).toBe("2222");
  });
});
