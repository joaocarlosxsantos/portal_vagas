import { NextResponse } from "next/server";
import { deleteUserData } from "@/db/repositories/user-data";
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
  deleteUserDataSchema,
  MAX_DELETE_DATA_PAYLOAD_BYTES,
} from "@/services/profile/data-schemas";
import { enforceDataDeleteRateLimit } from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceDataDeleteRateLimit({ userId: session.userId });

    await parseJsonBody(
      request,
      deleteUserDataSchema,
      MAX_DELETE_DATA_PAYLOAD_BYTES
    );

    const result = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => deleteUserData(tx, ctx.userId),
      { session }
    );

    return jsonNoStore(result, 200);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["DELETE"]);
}

export const GET = methodNotAllowed;
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
