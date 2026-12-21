import { z } from "zod";

export const AI_PROVIDERS = ["openai", "anthropic"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const AI_CREDENTIAL_LIMITS = {
  apiKeyMin: 16,
  apiKeyMax: 512,
  instructionMax: 300,
  maxCredentialsPayloadBytes: 2048,
  maxImprovePayloadBytes: 4096,
  maxOutputChars: 25_000,
} as const;

export const aiProviderSchema = z.enum(AI_PROVIDERS);

export const upsertAiCredentialSchema = z
  .object({
    provider: aiProviderSchema,
    apiKey: z
      .string()
      .trim()
      .min(
        AI_CREDENTIAL_LIMITS.apiKeyMin,
        "Chave de API muito curta (mínimo 16 caracteres)."
      )
      .max(
        AI_CREDENTIAL_LIMITS.apiKeyMax,
        "Chave de API excede o limite de 512 caracteres."
      )
      .refine(
        (val) => !/[\r\n\0]/.test(val),
        "Chave de API não pode conter quebras de linha ou caracteres de controle."
      ),
  })
  .strict();

export const deleteAiCredentialSchema = z
  .object({
    provider: aiProviderSchema.optional(),
  })
  .strict();

export const aiImproveDocumentSchema = z
  .object({
    provider: aiProviderSchema,
    locale: z.enum(["pt-BR", "en"]).optional().default("pt-BR"),
    instruction: z
      .string()
      .trim()
      .max(
        AI_CREDENTIAL_LIMITS.instructionMax,
        "Instrução excede o limite de 300 caracteres."
      )
      .optional(),
  })
  .strict();

export type UpsertAiCredentialInput = z.infer<typeof upsertAiCredentialSchema>;
export type DeleteAiCredentialInput = z.infer<typeof deleteAiCredentialSchema>;
export type AiImproveDocumentInput = z.infer<typeof aiImproveDocumentSchema>;

export interface AiCredentialStatusDto {
  provider: AiProvider;
  keyLast4: string;
  configured: true;
  createdAt: string;
  updatedAt: string;
}

export interface AiCredentialsListResponseDto {
  enabled: true;
  configured: boolean;
  provider: AiProvider | null;
  keyLast4: string | null;
  credentials: AiCredentialStatusDto[];
}
