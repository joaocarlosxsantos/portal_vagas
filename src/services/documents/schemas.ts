import { z } from "zod";

export const DOCUMENT_KINDS = ["resume", "cover_letter"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const MAX_DOCUMENT_PAYLOAD_BYTES = 100 * 1024; // 100 KB

export const DOCUMENT_LIMITS = {
  titleMax: 180,
  contentMax: 50_000,
} as const;

export const documentKindSchema = z.enum(DOCUMENT_KINDS);
export const documentIdSchema = z.string().uuid();

function checkPayloadBytes(val: unknown, ctx: z.RefinementCtx) {
  const byteLength = new TextEncoder().encode(JSON.stringify(val)).byteLength;
  if (byteLength > MAX_DOCUMENT_PAYLOAD_BYTES) {
    ctx.addIssue({
      code: "custom",
      message: "O documento excede o limite total de 100 KB.",
      path: [],
    });
  }
}

export const createDocumentSchema = z
  .object({
    jobId: z.string().uuid().nullable().optional().default(null),
    kind: documentKindSchema,
    title: z.string().trim().min(1).max(DOCUMENT_LIMITS.titleMax),
    content: z.string().max(DOCUMENT_LIMITS.contentMax),
  })
  .strict()
  .superRefine(checkPayloadBytes);

export const generateDocumentSchema = z
  .object({
    generate: z.literal(true),
    jobId: z.string().uuid().nullable().optional().default(null),
    kind: documentKindSchema,
    locale: z.enum(["pt-BR", "en"]).optional().default("pt-BR"),
  })
  .strict();

export const postDocumentSchema = z.union([
  generateDocumentSchema,
  createDocumentSchema,
]);

export const updateDocumentSchema = z
  .object({
    title: z.string().trim().min(1).max(DOCUMENT_LIMITS.titleMax).optional(),
    content: z.string().max(DOCUMENT_LIMITS.contentMax).optional(),
  })
  .strict()
  .refine((val) => val.title !== undefined || val.content !== undefined, {
    message: "Informe título ou conteúdo para atualizar.",
  })
  .superRefine(checkPayloadBytes);

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type GenerateDocumentInput = z.infer<typeof generateDocumentSchema>;
export type PostDocumentInput = z.infer<typeof postDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

export interface DocumentDto {
  id: string;
  userId: string;
  jobId: string | null;
  kind: DocumentKind;
  title: string;
  content: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
