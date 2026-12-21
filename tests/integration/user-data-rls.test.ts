import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import { createDocument } from "@/db/repositories/documents";
import { upsertProfile } from "@/db/repositories/profiles";
import { deleteUserData, exportUserData } from "@/db/repositories/user-data";
import { documents, profiles, users } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

let appPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "44444444-4444-4444-8444-444444444499",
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
      async (tx) => {
        await tx.delete(documents).where(eq(documents.userId, userA.id));
        await tx.delete(profiles).where(eq(profiles.userId, userA.id));
      },
      { pool: appPool }
    ).catch(() => undefined);
    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => {
        await tx.delete(documents).where(eq(documents.userId, userB.id));
        await tx.delete(profiles).where(eq(profiles.userId, userB.id));
      },
      { pool: appPool }
    ).catch(() => undefined);
  }
  await appPool?.end();
});

describe("T6: isolamento RLS em exportUserData e deleteUserData", () => {
  it("usuário A exporta apenas seus dados e nunca exporta ou apaga dados de B; apagar preserva a conta", async () => {
    await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => {
        await upsertProfile(tx, userA.id, {
          ...EMPTY_PROFILE,
          headline: "Perfil Privado A",
          summary: "Resumo exclusivo do usuário A.",
        });
        await createDocument(tx, userA.id, {
          jobId: null,
          kind: "resume",
          title: "Currículo A",
          content: "# Currículo A",
        });
      },
      { pool: appPool }
    );

    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => {
        await upsertProfile(tx, userB.id, {
          ...EMPTY_PROFILE,
          headline: "Perfil Privado B",
          summary: "Resumo exclusivo do usuário B.",
        });
        await createDocument(tx, userB.id, {
          jobId: null,
          kind: "cover_letter",
          title: "Carta B",
          content: "Carta privada B",
        });
      },
      { pool: appPool }
    );

    // A exporta seus próprios dados
    const exportA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => exportUserData(tx, userA.id),
      { pool: appPool }
    );
    expect(exportA.profile.headline).toBe("Perfil Privado A");
    expect(exportA.documents.some((d) => d.title === "Currículo A")).toBe(true);
    expect(exportA.documents.some((d) => d.title === "Carta B")).toBe(false);

    // A tentando exportar dados de B recebe perfil vazio e 0 documentos por RLS
    const exportBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => exportUserData(tx, userB.id),
      { pool: appPool }
    );
    expect(exportBAsA.profile.updatedAt).toBeNull();
    expect(exportBAsA.profile.headline).toBe("");
    expect(exportBAsA.documents).toHaveLength(0);

    // A tentando apagar dados de B não apaga nada
    const deleteBAsA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => deleteUserData(tx, userB.id),
      { pool: appPool }
    );
    expect(deleteBAsA.deletedProfile).toBe(false);
    expect(deleteBAsA.deletedDocuments).toBe(0);

    // Dados de B continuam intactos
    const exportB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) => exportUserData(tx, userB.id),
      { pool: appPool }
    );
    expect(exportB.profile.headline).toBe("Perfil Privado B");
    expect(exportB.documents.some((d) => d.title === "Carta B")).toBe(true);

    // A apaga seus próprios dados e mantém sua conta em app.users
    const deleteA = await withUserTransaction(
      makeCtx(userA.id),
      (tx) => deleteUserData(tx, userA.id),
      { pool: appPool }
    );
    expect(deleteA.deleted).toBe(true);
    expect(deleteA.deletedProfile).toBe(true);
    expect(deleteA.deletedDocuments).toBeGreaterThanOrEqual(1);

    const afterDeleteA = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => {
        const exported = await exportUserData(tx, userA.id);
        const accountRows = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userA.id));
        return { exported, accountExists: accountRows.length === 1 };
      },
      { pool: appPool }
    );

    expect(afterDeleteA.exported.profile.updatedAt).toBeNull();
    expect(afterDeleteA.exported.documents).toHaveLength(0);
    expect(afterDeleteA.accountExists).toBe(true);
  });
});
