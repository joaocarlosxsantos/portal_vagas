import { NextResponse } from "next/server";
import {
  deleteAiCredential,
  listAiCredentialStatuses,
  upsertAiCredential,
} from "@/db/repositories/ai-credentials";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import {
  assertAiFeaturesEnabled,
  getAiEncryptionSecret,
} from "@/services/ai/config";
import { encryptUserAiKey } from "@/services/ai/crypto";
import {
  AI_CREDENTIAL_LIMITS,
  aiProviderSchema,
  deleteAiCredentialSchema,
  upsertAiCredentialSchema,
} from "@/services/ai/schemas";
import { assertRequestCsrf } from "@/services/auth/csrf";
import {
  requireSession,
  withAuthenticatedTransaction,
} from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import {
  enforceAiCredentialsRateLimit,
  enforceAuthenticatedUserReadRateLimit,
} from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAiFeaturesEnabled();
    const session = await requireSession(request);
    await enforceAuthenticatedUserReadRateLimit({ userId: session.userId });

    const credentials = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => listAiCredentialStatuses(tx, ctx.userId),
      { session }
    );

    const primary = credentials[0] ?? null;

    return jsonNoStore(
      {
        enabled: true,
        configured: credentials.length > 0,
        provider: primary?.provider ?? null,
        keyLast4: primary?.keyLast4 ?? null,
        credentials,
      },
      200
    );
  });
}

export async function PUT(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAiFeaturesEnabled();
    const secret = getAiEncryptionSecret();
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAiCredentialsRateLimit({ userId: session.userId });

    const body = await parseJsonBody(
      request,
      upsertAiCredentialSchema,
      AI_CREDENTIAL_LIMITS.maxCredentialsPayloadBytes
    );

    const { encryptedKey, keyLast4 } = encryptUserAiKey(body.apiKey, secret, {
      userId: session.userId,
      provider: body.provider,
    });

    const status = await withAuthenticatedTransaction(
      request,
      (tx, ctx) =>
        upsertAiCredential(tx, ctx.userId, {
          provider: body.provider,
          encryptedKey,
          keyLast4,
        }),
      { session }
    );

    return jsonNoStore(status, 200);
  });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAiFeaturesEnabled();
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAiCredentialsRateLimit({ userId: session.userId });

    const url = new URL(request.url);
    const providerQuery = url.searchParams.get("provider");
    let provider = providerQuery
      ? aiProviderSchema.parse(providerQuery)
      : undefined;

    if (!provider && request.headers.get("content-length") && Number(request.headers.get("content-length")) > 0) {
      const parsedBody = await parseJsonBody(
        request,
        deleteAiCredentialSchema,
        AI_CREDENTIAL_LIMITS.maxCredentialsPayloadBytes
      );
      provider = parsedBody.provider;
    }

    const deletedCount = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => deleteAiCredential(tx, ctx.userId, provider),
      { session }
    );

    return jsonNoStore(
      {
        deleted: deletedCount > 0,
        deletedCount,
      },
      200
    );
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD", "PUT", "DELETE"]);
}

export const POST = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
