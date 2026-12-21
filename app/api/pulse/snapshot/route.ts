import { NextResponse } from "next/server";
import { methodNotAllowedResponse } from "@/lib/http/error-response";
import { jsonNoStore } from "@/lib/http/json";
import {
  buildPulseSnapshot,
  isAuthorizedPulseSnapshotRequest,
} from "@/services/pulse/snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isAuthorizedPulseSnapshotRequest(request)) {
    return jsonNoStore({ error: "unauthorized" }, 401);
  }

  const snapshot = await buildPulseSnapshot();
  return jsonNoStore(snapshot, 200);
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
