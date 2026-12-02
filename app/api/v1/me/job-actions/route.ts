import { NextResponse } from "next/server";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { handleListUserJobActionsRequest } from "@/services/jobs/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return withAuthRoute(() => handleListUserJobActionsRequest(request));
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD"]);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
