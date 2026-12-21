import { NextResponse } from "next/server";
import { getProfileByUserId, upsertProfile } from "@/db/repositories/profiles";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import { requireSession, withAuthenticatedTransaction } from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import {
  MAX_PROFILE_PAYLOAD_BYTES,
  profileInputSchema,
} from "@/services/profile/schemas";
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

    const profile = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => getProfileByUserId(tx, ctx.userId),
      { session }
    );

    return jsonNoStore({ profile }, 200);
  });
}

export async function PUT(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const body = await parseJsonBody(
      request,
      profileInputSchema,
      MAX_PROFILE_PAYLOAD_BYTES
    );

    const profile = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => upsertProfile(tx, ctx.userId, body),
      { session }
    );

    return jsonNoStore({ profile }, 200);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD", "PUT"]);
}

export const POST = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
