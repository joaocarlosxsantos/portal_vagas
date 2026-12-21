import { NextResponse } from "next/server";
import { findCatalogJobDetailById } from "@/db/repositories/jobs";
import { getProfileByUserId } from "@/db/repositories/profiles";
import { NotFoundError } from "@/lib/errors";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore } from "@/lib/http/json";
import { requireSession, withAuthenticatedTransaction } from "@/services/auth/dal";
import { assertUuidParam } from "@/services/jobs/schemas";
import { matchJobToProfile } from "@/services/match/engine";
import { enforceAuthenticatedUserReadRateLimit } from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const session = await requireSession(request);
    await enforceAuthenticatedUserReadRateLimit({ userId: session.userId });

    const { id } = await context.params;
    const jobId = assertUuidParam(id, "id");

    const match = await withAuthenticatedTransaction(
      request,
      async (tx, ctx) => {
        const job = await findCatalogJobDetailById(tx, {
          userId: ctx.userId,
          jobId,
        });
        if (!job) {
          throw new NotFoundError("Vaga não encontrada.");
        }

        const profile = await getProfileByUserId(tx, ctx.userId);
        return matchJobToProfile(profile, job);
      },
      { session }
    );

    return jsonNoStore({ match }, 200);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD"]);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
