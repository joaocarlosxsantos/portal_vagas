import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import {
  createDocument,
  deleteDocument,
  getDocumentById,
  listDocuments,
  updateDocument,
} from "@/db/repositories/documents";
import { documents } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";

let appPool: Pool;
let syncPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "55555555-5555-4555-8555-555555555501",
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
      async (tx) => tx.delete(documents).where(eq(documents.userId, userA.id)),
      { pool: appPool }
    ).catch(() => undefined);
    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => tx.delete(documents).where(eq(documents.userId, userB.id)),
      { pool: appPool }
    ).catch(() => undefined);
  }
  await appPool?.end();
  await syncPool?.end();
});

describe("T3: isolamento RLS e constraints em app.documents", () => {
  it("conexão app sem app.user_id lê zero documentos e falha INSERT", async () => {
    const rows = await appPool.query("SELECT * FROM app.documents");
    expect(rows.rows).toHaveLength(0);

    await expect(
      appPool.query(
        "INSERT INTO app.documents (user_id, kind, title, content) VALUES ($1, $2, $3, $4)",
        [userA.id, "resume", "Sem contexto", "Texto"]
      )
    ).rejects.toThrow();
  });

  it("usuário A cria, lê, atualiza (incrementa version) e não acessa documentos de B", async () => {
    const docA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        createDocument(tx, userA.id, {
          jobId: null,
          kind: "resume",
          title: "Currículo A",
          content: "# Usuário A",
        }),
      { pool: appPool }
    );
    expect(docA.version).toBe(1);

    const docB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) =>
        createDocument(tx, userB.id, {
          jobId: null,
          kind: "cover_letter",
          title: "Carta B",
          content: "# Usuário B",
        }),
      { pool: appPool }
    );
    expect(docB.version).toBe(1);

    // Usuário A só enxerga seu documento
    const listA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => listDocuments(tx, userA.id),
      { pool: appPool }
    );
    expect(listA.some((d) => d.id === docB.id)).toBe(false);

    const readBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => getDocumentById(tx, userA.id, docB.id),
      { pool: appPool }
    );
    expect(readBAsA).toBeNull();

    // Usuário A não consegue atualizar ou deletar o documento de B
    const updateBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        updateDocument(tx, userA.id, docB.id, {
          title: "Invasão",
        }),
      { pool: appPool }
    );
    expect(updateBAsA).toBeNull();

    const deleteBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => deleteDocument(tx, userA.id, docB.id),
      { pool: appPool }
    );
    expect(deleteBAsA).toBe(false);

    // Usuário A atualiza seu próprio documento e version incrementa para 2
    const updatedA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        updateDocument(tx, userA.id, docA.id, {
          title: "Currículo A v2",
          content: "# Usuário A atualizado",
        }),
      { pool: appPool }
    );
    expect(updatedA?.version).toBe(2);
    expect(updatedA?.title).toBe("Currículo A v2");

    // CHECK constraints: kind inválido falha
    await expect(
      withUserTransaction(
        makeCtx(userA.id),
        async (tx) =>
          tx.insert(documents).values({
            userId: userA.id,
            kind: "invalid" as "resume",
            title: "Teste",
            content: "Teste",
          }),
        { pool: appPool }
      )
    ).rejects.toThrow();
  });

  it("sync não possui acesso a app.documents e reutilização de conexão não vaza contexto", async () => {
    await expect(syncPool.query("SELECT * FROM app.documents")).rejects.toThrow();

    const leaked = await appPool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM app.documents"
    );
    expect(leaked.rows[0]?.count).toBe(0);
  });
});
