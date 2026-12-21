import { NextResponse } from "next/server";
import { getEncryptedAiKeyRow } from "@/db/repositories/ai-credentials";
import {
  getDocumentById,
  getDocumentGenerationContext,
  updateDocument,
} from "@/db/repositories/documents";
import { getProfileByUserId } from "@/db/repositories/profiles";
import { NotFoundError, ValidationError } from "@/lib/errors";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import {
  assertAiFeaturesEnabled,
  getAiEncryptionSecret,
} from "@/services/ai/config";
import { decryptUserAiKey } from "@/services/ai/crypto";
import {
  buildAiImprovePrompts,
  sanitizeAndValidateAiOutput,
} from "@/services/ai/improve-document";
import { callAiProvider } from "@/services/ai/providers";
import {
  AI_CREDENTIAL_LIMITS,
  aiImproveDocumentSchema,
} from "@/services/ai/schemas";
import { assertRequestCsrf } from "@/services/auth/csrf";
import {
  requireSession,
  withAuthenticatedTransaction,
} from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import { documentIdSchema } from "@/services/documents/schemas";
import { enforceAiImproveRateLimit } from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseDocumentId(rawId: string): string {
  const parsed = documentIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new ValidationError("ID de documento inválido.");
  }
  return parsed.data;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAiFeaturesEnabled();
    const secret = getAiEncryptionSecret();
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAiImproveRateLimit({ userId: session.userId });

    const { id } = await context.params;
    const documentId = parseDocumentId(id);
    const body = await parseJsonBody(
      request,
      aiImproveDocumentSchema,
      AI_CREDENTIAL_LIMITS.maxImprovePayloadBytes
    );

    const snapshot = await withAuthenticatedTransaction(
      request,
      async (tx, ctx) => {
        const doc = await getDocumentById(tx, ctx.userId, documentId);
        if (!doc) {
          throw new NotFoundError("Documento não encontrado.");
        }

        const [profile, genCtx, keyRow] = await Promise.all([
          getProfileByUserId(tx, ctx.userId),
          getDocumentGenerationContext(tx, ctx.userId, doc.jobId),
          getEncryptedAiKeyRow(tx, ctx.userId, body.provider),
        ]);

        if (!keyRow) {
          throw new ValidationError(
            "Nenhuma chave de API configurada para este provedor. Cadastre sua chave em /perfil."
          );
        }

        return {
          doc,
          profile,
          userName: genCtx.userName,
          job: genCtx.job,
          encryptedKey: keyRow.encryptedKey,
        };
      },
      { session }
    );

    const apiKey = decryptUserAiKey(snapshot.encryptedKey, secret, {
      userId: session.userId,
      provider: body.provider,
    });

    const prompts = buildAiImprovePrompts({
      profile: snapshot.profile,
      userName: snapshot.userName,
      documentKind: snapshot.doc.kind,
      documentTitle: snapshot.doc.title,
      currentContent: snapshot.doc.content,
      job: snapshot.job,
      locale: body.locale,
      instruction: body.instruction,
    });

    const rawOutput = await callAiProvider({
      provider: body.provider,
      apiKey,
      systemPrompt: prompts.systemPrompt,
      userPrompt: prompts.userPrompt,
    });

    const validatedContent = sanitizeAndValidateAiOutput({
      rawOutput,
      profile: snapshot.profile,
      job: snapshot.job
        ? { title: snapshot.job.title, company: snapshot.job.company }
        : null,
    });

    const updated = await withAuthenticatedTransaction(
      request,
      (tx, ctx) =>
        updateDocument(tx, ctx.userId, documentId, {
          content: validatedContent,
        }),
      { session }
    );

    if (!updated) {
      throw new NotFoundError("Documento não encontrado.");
    }

    return jsonNoStore({ document: updated }, 200);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["POST"]);
}

export const GET = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
