import { NextResponse } from "next/server";
import { methodNotAllowedResponse } from "@/lib/http/error-response";
import { emptyNoStore } from "@/lib/http/json";
import { forwardPulseHit } from "@/services/pulse/hit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<NextResponse> {
  await forwardPulseHit(request);
  return emptyNoStore(204);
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
