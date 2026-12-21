import { NextResponse } from "next/server";
import {
  deleteDocument,
  getDocumentById,
  updateDocument,
} from "@/db/repositories/documents";
import { NotFoundError, ValidationError } from "@/lib/errors";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import {
  requireSession,
  withAuthenticatedTransaction,
} from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import {
  documentIdSchema,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  updateDocumentSchema,
} from "@/services/documents/schemas";
import {
  enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit,
} from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseDocumentId(rawId: string): string {
  const parsed = documentIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new ValidationError("ID de documento inválido.");
  }
  return parsed.data;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const session = await requireSession(request);
    await enforceAuthenticatedUserReadRateLimit({ userId: session.userId });
    const { id } = await context.params;
    const documentId = parseDocumentId(id);

    const document = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => getDocumentById(tx, ctx.userId, documentId),
      { session }
    );

    if (!document) {
      throw new NotFoundError("Documento não encontrado.");
    }

    return jsonNoStore({ document }, 200);
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const { id } = await context.params;
    const documentId = parseDocumentId(id);
    const body = await parseJsonBody(
      request,
      updateDocumentSchema,
      MAX_DOCUMENT_PAYLOAD_BYTES
    );

    const document = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => updateDocument(tx, ctx.userId, documentId, body),
      { session }
    );

    if (!document) {
      throw new NotFoundError("Documento não encontrado.");
    }

    return jsonNoStore({ document }, 200);
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const { id } = await context.params;
    const documentId = parseDocumentId(id);

    const deleted = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => deleteDocument(tx, ctx.userId, documentId),
      { session }
    );

    if (!deleted) {
      throw new NotFoundError("Documento não encontrado.");
    }

    return jsonNoStore({ deleted: true, id: documentId }, 200);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD", "PUT", "DELETE"]);
}

export const POST = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
