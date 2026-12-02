import { NextResponse } from "next/server";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { handlePutSavedJobRequest } from "@/services/jobs/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const { id } = await context.params;
    return handlePutSavedJobRequest(request, id);
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["PUT"]);
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const POST = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
