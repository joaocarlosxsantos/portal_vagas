import { authApiClient, type AuthApiResult } from "@/lib/client/auth-api";
import type {
  CreateDocumentInput,
  DocumentDto,
  DocumentKind,
  UpdateDocumentInput,
} from "@/services/documents/schemas";

export interface DocumentsListResponseDto {
  documents: DocumentDto[];
}

export interface DocumentResponseDto {
  document: DocumentDto;
}

export interface DeleteDocumentResponseDto {
  deleted: boolean;
  id: string;
}

export function createDocumentsApiClient(client = authApiClient) {
  return {
    listDocuments(params?: {
      jobId?: string;
      kind?: DocumentKind;
    }): Promise<AuthApiResult<DocumentsListResponseDto>> {
      const search = new URLSearchParams();
      if (params?.jobId) {
        search.set("jobId", params.jobId);
      }
      if (params?.kind) {
        search.set("kind", params.kind);
      }
      const query = search.toString();
      return client.getJson<DocumentsListResponseDto>(
        query ? `/api/v1/me/documents?${query}` : "/api/v1/me/documents"
      );
    },

    getDocument(id: string): Promise<AuthApiResult<DocumentResponseDto>> {
      return client.getJson<DocumentResponseDto>(
        `/api/v1/me/documents/${encodeURIComponent(id)}`
      );
    },

    generateDocument(params: {
      jobId?: string | null;
      kind: DocumentKind;
      locale?: "pt-BR" | "en";
    }): Promise<AuthApiResult<DocumentResponseDto>> {
      return client.mutateWithCsrf<DocumentResponseDto>(
        "POST",
        "/api/v1/me/documents",
        {
          generate: true,
          jobId: params.jobId ?? null,
          kind: params.kind,
          locale: params.locale ?? "pt-BR",
        }
      );
    },

    createDocument(
      input: CreateDocumentInput
    ): Promise<AuthApiResult<DocumentResponseDto>> {
      return client.mutateWithCsrf<DocumentResponseDto>(
        "POST",
        "/api/v1/me/documents",
        input as unknown as Record<string, unknown>
      );
    },

    updateDocument(
      id: string,
      input: UpdateDocumentInput
    ): Promise<AuthApiResult<DocumentResponseDto>> {
      return client.mutateWithCsrf<DocumentResponseDto>(
        "PUT",
        `/api/v1/me/documents/${encodeURIComponent(id)}`,
        input as unknown as Record<string, unknown>
      );
    },

    deleteDocument(id: string): Promise<AuthApiResult<DeleteDocumentResponseDto>> {
      return client.mutateWithCsrf<DeleteDocumentResponseDto>(
        "DELETE",
        `/api/v1/me/documents/${encodeURIComponent(id)}`,
        {}
      );
    },
  };
}

export const documentsApiClient = createDocumentsApiClient();
