import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { documents, jobs, users } from "@/db/schema";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import type {
  CreateDocumentInput,
  DocumentDto,
  DocumentKind,
  UpdateDocumentInput,
} from "@/services/documents/schemas";
import type { DocumentJobContext } from "@/services/documents/matching";

function mapRowToDto(row: typeof documents.$inferSelect): DocumentDto {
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

export async function listDocuments(
  tx: UserTransactionDb,
  userId: string,
  filters?: { jobId?: string; kind?: DocumentKind }
): Promise<DocumentDto[]> {
  const conditions = [eq(documents.userId, userId)];
  if (filters?.jobId) {
    conditions.push(eq(documents.jobId, filters.jobId));
  }
  if (filters?.kind) {
    conditions.push(eq(documents.kind, filters.kind));
  }

  const rows = await tx
    .select()
    .from(documents)
    .where(and(...conditions))
    .orderBy(desc(documents.updatedAt), desc(documents.createdAt))
    .limit(100);

  return rows.map(mapRowToDto);
}

export async function getDocumentById(
  tx: UserTransactionDb,
  userId: string,
  id: string
): Promise<DocumentDto | null> {
  const rows = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .limit(1);

  const row = rows[0];
  return row ? mapRowToDto(row) : null;
}

export async function createDocument(
  tx: UserTransactionDb,
  userId: string,
  input: CreateDocumentInput
): Promise<DocumentDto> {
  const rows = await tx
    .insert(documents)
    .values({
      userId,
      jobId: input.jobId ?? null,
      kind: input.kind,
      title: input.title,
      content: input.content,
      version: 1,
    })
    .returning();

  const row = rows[0];
  if (!row) {
    throw new Error("Falha ao criar documento.");
  }

  return mapRowToDto(row);
}

export async function updateDocument(
  tx: UserTransactionDb,
  userId: string,
  id: string,
  input: UpdateDocumentInput
): Promise<DocumentDto | null> {
  const updates: {
    title?: string;
    content?: string;
    version: ReturnType<typeof sql<number>>;
  } = {
    version: sql<number>`${documents.version} + 1`,
  };

  if (input.title !== undefined) {
    updates.title = input.title;
  }
  if (input.content !== undefined) {
    updates.content = input.content;
  }

  const rows = await tx
    .update(documents)
    .set(updates)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .returning();

  const row = rows[0];
  return row ? mapRowToDto(row) : null;
}

export async function deleteDocument(
  tx: UserTransactionDb,
  userId: string,
  id: string
): Promise<boolean> {
  const rows = await tx
    .delete(documents)
    .where(and(eq(documents.id, id), eq(documents.userId, userId)))
    .returning({ id: documents.id });

  return rows.length > 0;
}

export async function getDocumentGenerationContext(
  tx: UserTransactionDb,
  userId: string,
  jobId: string | null
): Promise<{ userName: string; job: DocumentJobContext | null; jobFound: boolean }> {
  const userRows = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const userName = userRows[0]?.name ?? "";

  if (!jobId) {
    return { userName, job: null, jobFound: true };
  }

  const jobRows = await tx
    .select({
      id: jobs.id,
      title: jobs.title,
      company: jobs.company,
      descriptionText: jobs.descriptionText,
      stackTags: jobs.stackTags,
      workMode: jobs.workMode,
      location: jobs.location,
    })
    .from(jobs)
    .where(eq(jobs.id, jobId))
    .limit(1);

  const jobRow = jobRows[0];
  if (!jobRow) {
    return { userName, job: null, jobFound: false };
  }

  return {
    userName,
    jobFound: true,
    job: {
      id: jobRow.id,
      title: jobRow.title,
      company: jobRow.company,
      descriptionText: jobRow.descriptionText,
      stackTags: jobRow.stackTags,
      workMode: jobRow.workMode,
      location: jobRow.location,
    },
  };
}
