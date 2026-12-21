import { z } from "zod";
import type { AiProvider } from "@/services/ai/schemas";
import type { DocumentDto } from "@/services/documents/schemas";
import type { ProfileDto } from "@/services/profile/schemas";

export const DELETE_DATA_CONFIRMATION_WORD = "APAGAR" as const;
export const MAX_DELETE_DATA_PAYLOAD_BYTES = 256;
export const USER_DATA_EXPORT_FILENAME = "radardev-meus-dados.json";

export const deleteUserDataSchema = z
  .object({
    confirmation: z.literal(DELETE_DATA_CONFIRMATION_WORD, {
      error: `Digite exatamente ${DELETE_DATA_CONFIRMATION_WORD} para confirmar.`,
    }),
  })
  .strict();

export type DeleteUserDataInput = z.infer<typeof deleteUserDataSchema>;

export interface UserDataAiCredentialExportDto {
  provider: AiProvider;
  keyLast4: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserDataExportDto {
  schemaVersion: 1;
  exportedAt: string;
  profile: ProfileDto;
  documents: DocumentDto[];
  aiCredentials: UserDataAiCredentialExportDto[];
}

export interface DeleteUserDataResultDto {
  deleted: true;
  deletedProfile: boolean;
  deletedDocuments: number;
  deletedAiCredentials: number;
}
