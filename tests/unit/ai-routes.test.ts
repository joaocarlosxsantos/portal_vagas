import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const {
  requireSessionMock,
  withAuthenticatedTransactionMock,
  assertAllowedMutationOriginMock,
  assertRequestCsrfMock,
  enforceReadRateLimitMock,
  enforceAiCredsRateLimitMock,
  enforceAiImproveRateLimitMock,
  listAiCredentialStatusesMock,
  upsertAiCredentialMock,
  deleteAiCredentialMock,
  getEncryptedAiKeyRowMock,
  getDocumentByIdMock,
  getProfileByUserIdMock,
  getDocumentGenerationContextMock,
  updateDocumentMock,
  callAiProviderMock,
} = vi.hoisted(() => ({
  requireSessionMock: vi.fn(),
  withAuthenticatedTransactionMock: vi.fn(),
  assertAllowedMutationOriginMock: vi.fn(),
  assertRequestCsrfMock: vi.fn(),
  enforceReadRateLimitMock: vi.fn(),
  enforceAiCredsRateLimitMock: vi.fn(),
  enforceAiImproveRateLimitMock: vi.fn(),
  listAiCredentialStatusesMock: vi.fn(),
  upsertAiCredentialMock: vi.fn(),
  deleteAiCredentialMock: vi.fn(),
  getEncryptedAiKeyRowMock: vi.fn(),
  getDocumentByIdMock: vi.fn(),
  getProfileByUserIdMock: vi.fn(),
  getDocumentGenerationContextMock: vi.fn(),
  updateDocumentMock: vi.fn(),
  callAiProviderMock: vi.fn(),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: requireSessionMock,
  withAuthenticatedTransaction: withAuthenticatedTransactionMock,
}));

vi.mock("@/services/auth/origin", () => ({
  assertAllowedMutationOrigin: assertAllowedMutationOriginMock,
}));

vi.mock("@/services/auth/csrf", () => ({
  assertRequestCsrf: assertRequestCsrfMock,
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserReadRateLimit: enforceReadRateLimitMock,
  enforceAiCredentialsRateLimit: enforceAiCredsRateLimitMock,
  enforceAiImproveRateLimit: enforceAiImproveRateLimitMock,
}));

vi.mock("@/db/repositories/ai-credentials", () => ({
  listAiCredentialStatuses: listAiCredentialStatusesMock,
  upsertAiCredential: upsertAiCredentialMock,
  deleteAiCredential: deleteAiCredentialMock,
  getEncryptedAiKeyRow: getEncryptedAiKeyRowMock,
}));

vi.mock("@/db/repositories/documents", () => ({
  getDocumentById: getDocumentByIdMock,
  getDocumentGenerationContext: getDocumentGenerationContextMock,
  updateDocument: updateDocumentMock,
}));

vi.mock("@/db/repositories/profiles", () => ({
  getProfileByUserId: getProfileByUserIdMock,
}));

vi.mock("@/services/ai/providers", () => ({
  callAiProvider: callAiProviderMock,
}));

import {
  DELETE as deleteCreds,
  GET as getCreds,
  PUT as putCreds,
} from "../../app/api/v1/me/ai-credentials/route";
import { POST as postImprove } from "../../app/api/v1/me/documents/[id]/ai-improve/route";
import { encryptUserAiKey } from "@/services/ai/crypto";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const DOC_ID = "22222222-2222-4222-8222-222222222222";
const TEST_SECRET = "0123456789abcdef0123456789abcdef";

describe("AI BYOK API routes", () => {
  const originalFlag = process.env.AI_FEATURES_ENABLED;
  const originalSecret = process.env.AI_KEY_ENCRYPTION_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.AI_FEATURES_ENABLED;
    delete process.env.AI_KEY_ENCRYPTION_SECRET;

    requireSessionMock.mockResolvedValue({
      userId: USER_ID,
      tokenHash: "a".repeat(64),
    });
    withAuthenticatedTransactionMock.mockImplementation(
      async (_req: Request, fn: (tx: unknown, ctx: { userId: string }) => unknown) =>
        fn({}, { userId: USER_ID })
    );
  });

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.AI_FEATURES_ENABLED;
    else process.env.AI_FEATURES_ENABLED = originalFlag;

    if (originalSecret === undefined) delete process.env.AI_KEY_ENCRYPTION_SECRET;
    else process.env.AI_KEY_ENCRYPTION_SECRET = originalSecret;
  });

  it("responde 404 claro em todas as rotas quando AI_FEATURES_ENABLED está desligada", async () => {
    const r1 = await getCreds(new Request("http://localhost:3000/api/v1/me/ai-credentials"));
    const r2 = await putCreds(
      new Request("http://localhost:3000/api/v1/me/ai-credentials", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", apiKey: "sk-test-12345678901234" }),
      })
    );
    const r3 = await deleteCreds(
      new Request("http://localhost:3000/api/v1/me/ai-credentials", { method: "DELETE" })
    );
    const r4 = await postImprove(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_ID}/ai-improve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai" }),
      }),
      { params: Promise.resolve({ id: DOC_ID }) }
    );

    expect(r1.status).toBe(404);
    expect(r2.status).toBe(404);
    expect(r3.status).toBe(404);
    expect(r4.status).toBe(404);
    expect(callAiProviderMock).not.toHaveBeenCalled();
  });

  it("cadastra chave cifrada em PUT e devolve apenas provider + last4 em GET", async () => {
    process.env.AI_FEATURES_ENABLED = "true";
    process.env.AI_KEY_ENCRYPTION_SECRET = TEST_SECRET;

    const rawKey = "sk-proj-secret-key-9876543210-WXYZ";
    upsertAiCredentialMock.mockResolvedValueOnce({
      provider: "openai",
      keyLast4: "WXYZ",
      configured: true,
      createdAt: "2026-12-21T10:00:00.000Z",
      updatedAt: "2026-12-21T10:00:00.000Z",
    });

    const putRes = await putCreds(
      new Request("http://localhost:3000/api/v1/me/ai-credentials", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai", apiKey: rawKey }),
      })
    );
    expect(putRes.status).toBe(200);
    const putText = await putRes.text();
    expect(putText).not.toContain(rawKey);
    expect(putText).toContain("WXYZ");
    expect(upsertAiCredentialMock).toHaveBeenCalledTimes(1);
    const savedArg = upsertAiCredentialMock.mock.calls[0]?.[2] as {
      encryptedKey: string;
      keyLast4: string;
    };
    expect(savedArg.keyLast4).toBe("WXYZ");
    expect(savedArg.encryptedKey).not.toContain(rawKey);

    listAiCredentialStatusesMock.mockResolvedValueOnce([
      {
        provider: "openai",
        keyLast4: "WXYZ",
        configured: true,
        createdAt: "2026-12-21T10:00:00.000Z",
        updatedAt: "2026-12-21T10:00:00.000Z",
      },
    ]);
    const getRes = await getCreds(
      new Request("http://localhost:3000/api/v1/me/ai-credentials")
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as Record<string, unknown>;
    expect(getJson.configured).toBe(true);
    expect(getJson.provider).toBe("openai");
    expect(getJson.keyLast4).toBe("WXYZ");
    expect(JSON.stringify(getJson)).not.toContain("encryptedKey");
  });

  it("melhora documento com IA quando fatos conferem com o perfil e rejeita alucinação", async () => {
    process.env.AI_FEATURES_ENABLED = "true";
    process.env.AI_KEY_ENCRYPTION_SECRET = TEST_SECRET;

    const { encryptedKey } = encryptUserAiKey(
      "sk-proj-secret-key-9876543210-WXYZ",
      TEST_SECRET,
      { userId: USER_ID, provider: "openai" }
    );

    const baseDoc = {
      id: DOC_ID,
      userId: USER_ID,
      jobId: null,
      kind: "resume",
      title: "Currículo",
      content: "# Ana\n\nTypeScript.",
      version: 1,
      createdAt: "2026-12-21T10:00:00.000Z",
      updatedAt: "2026-12-21T10:00:00.000Z",
    };

    const baseProfile = {
      headline: "Dev TypeScript",
      summary: "Experiência em TypeScript.",
      location: "Brasil",
      links: {},
      skills: [{ name: "TypeScript", years: 3 }],
      languages: [],
      experiences: [
        {
          company: "Acme Corp",
          role: "Dev TypeScript",
          startDate: "2022-01",
          endDate: null,
          current: true,
          description: "APIs",
          bullets: [],
        },
      ],
      education: [],
      projects: [],
      certifications: [],
    };

    getDocumentByIdMock.mockResolvedValue(baseDoc);
    getProfileByUserIdMock.mockResolvedValue(baseProfile);
    getDocumentGenerationContextMock.mockResolvedValue({
      userName: "Ana",
      job: null,
      jobFound: true,
    });
    getEncryptedAiKeyRowMock.mockResolvedValue({
      encryptedKey,
      keyLast4: "WXYZ",
    });

    // 1) Resposta alucinada deve falhar (400) e não atualizar o documento
    callAiProviderMock.mockResolvedValueOnce(
      "# Ana\n\nTrabalhei na Google com Kubernetes."
    );
    const badRes: NextResponse = await postImprove(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_ID}/ai-improve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai" }),
      }),
      { params: Promise.resolve({ id: DOC_ID }) }
    );
    expect(badRes.status).toBe(400);
    expect(updateDocumentMock).not.toHaveBeenCalled();

    // 2) Resposta válida atualiza documento para v2
    callAiProviderMock.mockResolvedValueOnce(
      "# Ana\n\nDev TypeScript na Acme Corp com foco em TypeScript."
    );
    updateDocumentMock.mockResolvedValueOnce({
      ...baseDoc,
      content: "# Ana\n\nDev TypeScript na Acme Corp com foco em TypeScript.",
      version: 2,
    });

    const okRes = await postImprove(
      new Request(`http://localhost:3000/api/v1/me/documents/${DOC_ID}/ai-improve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "openai" }),
      }),
      { params: Promise.resolve({ id: DOC_ID }) }
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { document: { version: number } };
    expect(okJson.document.version).toBe(2);
  });
});
