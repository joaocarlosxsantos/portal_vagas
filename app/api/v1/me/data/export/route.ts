import { NextResponse } from "next/server";
import { exportUserData } from "@/db/repositories/user-data";
import {
  AUTH_CACHE_CONTROL,
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import {
  requireSession,
  withAuthenticatedTransaction,
} from "@/services/auth/dal";
import { USER_DATA_EXPORT_FILENAME } from "@/services/profile/data-schemas";
import { enforceDataExportRateLimit } from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    const session = await requireSession(request);
    await enforceDataExportRateLimit({ userId: session.userId });

    const data = await withAuthenticatedTransaction(
      request,
      (tx, ctx) => exportUserData(tx, ctx.userId),
      { session }
    );

    const headers = new Headers({
      "Cache-Control": AUTH_CACHE_CONTROL,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${USER_DATA_EXPORT_FILENAME}"`,
      "X-Content-Type-Options": "nosniff",
    });

    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers,
    });
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["GET", "HEAD"]);
}

export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
