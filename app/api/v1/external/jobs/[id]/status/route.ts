import { NextResponse } from "next/server";
import { UnauthorizedError } from "@/lib/errors";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import {
  EXTERNAL_API_HEADERS,
  authenticateExternalRequest,
} from "@/services/external-api/auth";
import { updateUserJobStatusForUser } from "@/services/jobs/actions";
import { patchJobStatusBodySchema } from "@/services/jobs/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const identity = await authenticateExternalRequest(request);
    if (!identity) {
      throw new UnauthorizedError("Não autorizado.");
    }

    const { id } = await context.params;
    const body = await parseJsonBody(request, patchJobStatusBodySchema);
    const payload = await updateUserJobStatusForUser(
      identity.userId,
      id,
      body.status
    );
    return jsonNoStore(payload, 200, EXTERNAL_API_HEADERS);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["PATCH"]);
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
