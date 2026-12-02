import { NextResponse } from "next/server";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { handleCronSyncRequest } from "@/services/sync/cron";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<NextResponse> {
  return withAuthRoute(() => handleCronSyncRequest(request));
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET"]);
}

export const HEAD = methodNotAllowed;
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
