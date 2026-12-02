import { NextResponse } from "next/server";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  return withAuthRoute(() => handleLoginRequest(request));
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["POST"]);
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
