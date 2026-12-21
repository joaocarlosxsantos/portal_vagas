import { NextResponse } from "next/server";
import {
  createDocument,
  getDocumentGenerationContext,
  listDocuments,
} from "@/db/repositories/documents";
import { getProfileByUserId } from "@/db/repositories/profiles";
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
import { generateCoverLetterMarkdown } from "@/services/documents/cover-letter";
import { generateResumeMarkdown } from "@/services/documents/resume";
import {
  documentIdSchema,
  documentKindSchema,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  postDocumentSchema,
  type DocumentKind,
} from "@/services/documents/schemas";
import {
  enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit,
} from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const session = await requireSession(request);
    await enforceAuthenticatedUserReadRateLimit({ userId: session.userId });

    const url = new URL(request.url);
    const rawJobId = url.searchParams.get("jobId");
    const rawKind = url.searchParams.get("kind");

    let jobId: string | undefined;
    if (rawJobId !== null && rawJobId !== "") {
      const parsed = documentIdSchema.safeParse(rawJobId);
      if (!parsed.success) {
        throw new ValidationError("Parâmetro jobId inválido.");
      }
      jobId = parsed.data;
    }

    let kind: DocumentKind | undefined;
    if (rawKind !== null && rawKind !== "") {
      const parsed = documentKindSchema.safeParse(rawKind);
      if (!parsed.success) {
        throw new ValidationError("Parâmetro kind inválido.");
      }
      kind = parsed.data;
    }

    const documents = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => listDocuments(tx, ctx.userId, { jobId, kind }),
      { session }
    );

    return jsonNoStore({ documents }, 200);
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const body = await parseJsonBody(
      request,
      postDocumentSchema,
      MAX_DOCUMENT_PAYLOAD_BYTES
    );

    const document = await withAuthenticatedTransaction(
      request,
      async (tx, ctx) => {
        if ("generate" in body && body.generate === true) {
          const [profile, genCtx] = await Promise.all([
            getProfileByUserId(tx, ctx.userId),
            getDocumentGenerationContext(tx, ctx.userId, body.jobId ?? null),
          ]);

          if (body.jobId && !genCtx.jobFound) {
            throw new NotFoundError("Vaga não encontrada.");
          }

          const generated =
            body.kind === "resume"
              ? generateResumeMarkdown({
                  profile,
                  userName: genCtx.userName,
                  job: genCtx.job,
                  locale: body.locale,
                })
              : generateCoverLetterMarkdown({
                  profile,
                  userName: genCtx.userName,
                  job: genCtx.job,
                  locale: body.locale,
                });

          return createDocument(tx, ctx.userId, {
            jobId: body.jobId ?? null,
            kind: body.kind,
            title: generated.title,
            content: generated.content,
          });
        }

        const createInput = body as Exclude<typeof body, { generate: true }>;
        if (createInput.jobId) {
          const genCtx = await getDocumentGenerationContext(
            tx,
            ctx.userId,
            createInput.jobId
          );
          if (!genCtx.jobFound) {
            throw new NotFoundError("Vaga não encontrada.");
          }
        }

        return createDocument(tx, ctx.userId, createInput);
      },
      { session }
    );

    return jsonNoStore({ document }, 201);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD", "POST"]);
}

export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
