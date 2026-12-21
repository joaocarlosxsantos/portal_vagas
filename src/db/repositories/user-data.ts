import "server-only";

import { desc, eq } from "drizzle-orm";
import { listAiCredentialStatuses } from "@/db/repositories/ai-credentials";
import { getProfileByUserId } from "@/db/repositories/profiles";
import { documents, profiles, userAiCredentials } from "@/db/schema";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import type { DocumentDto } from "@/services/documents/schemas";
import type {
  DeleteUserDataResultDto,
  UserDataExportDto,
} from "@/services/profile/data-schemas";

function mapDocumentRowToDto(
  row: typeof documents.$inferSelect
): DocumentDto {
  return {
    id: row.id,
    userId: row.userId,
    jobId: row.jobId ?? null,
    kind: row.kind,
    title: row.title,
    content: row.content,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Exporta perfil e todos os documentos do usuário dentro da transação autenticada (RLS).
 */
export async function exportUserData(
  tx: UserTransactionDb,
  userId: string
): Promise<UserDataExportDto> {
  const [profile, documentRows, aiCredentialRows] = await Promise.all([
    getProfileByUserId(tx, userId),
    tx
      .select()
      .from(documents)
      .where(eq(documents.userId, userId))
      .orderBy(desc(documents.updatedAt), desc(documents.createdAt)),
    listAiCredentialStatuses(tx, userId),
  ]);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    profile,
    documents: documentRows.map(mapDocumentRowToDto),
    aiCredentials: aiCredentialRows.map((row) => ({
      provider: row.provider,
      keyLast4: row.keyLast4,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
  };
}

/**
 * Apaga perfil, documentos e credenciais de IA do usuário autenticado (RLS), preservando a conta e candidaturas.
 */
export async function deleteUserData(
  tx: UserTransactionDb,
  userId: string
): Promise<DeleteUserDataResultDto> {
  const deletedAiCreds = await tx
    .delete(userAiCredentials)
    .where(eq(userAiCredentials.userId, userId))
    .returning({ id: userAiCredentials.id });

  const deletedDocs = await tx
    .delete(documents)
    .where(eq(documents.userId, userId))
    .returning({ id: documents.id });

  const deletedProfiles = await tx
    .delete(profiles)
    .where(eq(profiles.userId, userId))
    .returning({ userId: profiles.userId });

  return {
    deleted: true,
    deletedProfile: deletedProfiles.length > 0,
    deletedDocuments: deletedDocs.length,
    deletedAiCredentials: deletedAiCreds.length,
  };
}
