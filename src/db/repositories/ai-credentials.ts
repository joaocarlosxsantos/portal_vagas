import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { userAiCredentials } from "@/db/schema";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import type {
  AiCredentialStatusDto,
  AiProvider,
} from "@/services/ai/schemas";

function mapRowToStatusDto(row: {
  provider: AiProvider;
  keyLast4: string;
  createdAt: Date;
  updatedAt: Date;
}): AiCredentialStatusDto {
  return {
    provider: row.provider,
    keyLast4: row.keyLast4.trim(),
    configured: true,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listAiCredentialStatuses(
  tx: UserTransactionDb,
  userId: string
): Promise<AiCredentialStatusDto[]> {
  const rows = await tx
    .select({
      provider: userAiCredentials.provider,
      keyLast4: userAiCredentials.keyLast4,
      createdAt: userAiCredentials.createdAt,
      updatedAt: userAiCredentials.updatedAt,
    })
    .from(userAiCredentials)
    .where(eq(userAiCredentials.userId, userId))
    .orderBy(desc(userAiCredentials.updatedAt));

  return rows.map(mapRowToStatusDto);
}

export async function upsertAiCredential(
  tx: UserTransactionDb,
  userId: string,
  input: {
    provider: AiProvider;
    encryptedKey: string;
    keyLast4: string;
  }
): Promise<AiCredentialStatusDto> {
  const rows = await tx
    .insert(userAiCredentials)
    .values({
      userId,
      provider: input.provider,
      encryptedKey: input.encryptedKey,
      keyLast4: input.keyLast4,
    })
    .onConflictDoUpdate({
      target: [userAiCredentials.userId, userAiCredentials.provider],
      set: {
        encryptedKey: input.encryptedKey,
        keyLast4: input.keyLast4,
      },
    })
    .returning({
      provider: userAiCredentials.provider,
      keyLast4: userAiCredentials.keyLast4,
      createdAt: userAiCredentials.createdAt,
      updatedAt: userAiCredentials.updatedAt,
    });

  const row = rows[0];
  if (!row) {
    throw new Error("Falha ao salvar credencial de IA.");
  }

  return mapRowToStatusDto(row);
}

export async function deleteAiCredential(
  tx: UserTransactionDb,
  userId: string,
  provider?: AiProvider
): Promise<number> {
  const condition = provider
    ? and(
        eq(userAiCredentials.userId, userId),
        eq(userAiCredentials.provider, provider)
      )
    : eq(userAiCredentials.userId, userId);

  const deleted = await tx
    .delete(userAiCredentials)
    .where(condition)
    .returning({ id: userAiCredentials.id });

  return deleted.length;
}

export async function getEncryptedAiKeyRow(
  tx: UserTransactionDb,
  userId: string,
  provider: AiProvider
): Promise<{ encryptedKey: string; keyLast4: string } | null> {
  const rows = await tx
    .select({
      encryptedKey: userAiCredentials.encryptedKey,
      keyLast4: userAiCredentials.keyLast4,
    })
    .from(userAiCredentials)
    .where(
      and(
        eq(userAiCredentials.userId, userId),
        eq(userAiCredentials.provider, provider)
      )
    )
    .limit(1);

  const row = rows[0];
  return row ? { encryptedKey: row.encryptedKey, keyLast4: row.keyLast4.trim() } : null;
}
