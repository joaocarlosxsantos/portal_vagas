import { after, NextResponse } from "next/server";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { handlePostRefreshSourceRequest } from "@/services/sync/refresh";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const { id } = await context.params;
    return handlePostRefreshSourceRequest(request, id, {
      scheduleAfter: (task) => {
        after(task);
      },
    });
  });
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
