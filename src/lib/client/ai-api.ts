import { authApiClient, type AuthApiResult } from "@/lib/client/auth-api";
import type {
  AiCredentialsListResponseDto,
  AiCredentialStatusDto,
  AiProvider,
} from "@/services/ai/schemas";
import type { DocumentDto } from "@/services/documents/schemas";

export interface DeleteAiCredentialResponseDto {
  deleted: boolean;
  deletedCount: number;
}

export interface ImproveDocumentResponseDto {
  document: DocumentDto;
}

export function createAiApiClient(client = authApiClient) {
  return {
    getCredentials(): Promise<AuthApiResult<AiCredentialsListResponseDto>> {
      return client.getJson<AiCredentialsListResponseDto>(
        "/api/v1/me/ai-credentials"
      );
    },

    saveCredential(input: {
      provider: AiProvider;
      apiKey: string;
    }): Promise<AuthApiResult<AiCredentialStatusDto>> {
      return client.mutateWithCsrf<AiCredentialStatusDto>(
        "PUT",
        "/api/v1/me/ai-credentials",
        input
      );
    },

    deleteCredential(
      provider?: AiProvider
    ): Promise<AuthApiResult<DeleteAiCredentialResponseDto>> {
      const query = provider
        ? `?provider=${encodeURIComponent(provider)}`
        : "";
      return client.mutateWithCsrf<DeleteAiCredentialResponseDto>(
        "DELETE",
        `/api/v1/me/ai-credentials${query}`,
        {}
      );
    },

    improveDocument(
      documentId: string,
      input: {
        provider: AiProvider;
        locale?: "pt-BR" | "en";
        instruction?: string;
      }
    ): Promise<AuthApiResult<ImproveDocumentResponseDto>> {
      return client.mutateWithCsrf<ImproveDocumentResponseDto>(
        "POST",
        `/api/v1/me/documents/${encodeURIComponent(documentId)}/ai-improve`,
        input
      );
    },
  };
}

export const aiApiClient = createAiApiClient();
