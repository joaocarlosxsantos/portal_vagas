import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppPool } from "@/db/client";
import {
  getExternalApiTokenClockState,
  revokeExternalApiTokensForUser,
} from "@/db/repositories/sessions";
import { ServiceUnavailableError } from "@/lib/errors";
import {
  methodNotAllowedResponse,
  withAuthRoute,
} from "@/lib/http/error-response";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import { requireSession } from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import {
  EXTERNAL_API_HEADERS,
  createExternalApiToken,
  getExternalSigningSecret,
} from "@/services/external-api/auth";
import { enforceAuthenticatedUserRateLimit } from "@/services/security/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createApiTokenBodySchema = z
  .object({
    expiresInDays: z.number().int().min(1).max(365).default(90),
  })
  .strict();

export async function POST(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const body = await parseJsonBody(request, createApiTokenBodySchema);
    const secret = getExternalSigningSecret();
    if (!secret) {
      throw new ServiceUnavailableError(
        "Emissão de token externo não configurada."
      );
    }

    const pool = getAppPool();
    const { dbNow, revokedAt } = await getExternalApiTokenClockState(
      pool,
      session.userId
    );
    const currentSeconds = Math.floor(dbNow.getTime() / 1000);
    const revokedSeconds = revokedAt
      ? Math.floor(revokedAt.getTime() / 1000)
      : null;
    const nowSeconds =
      revokedSeconds !== null && currentSeconds <= revokedSeconds
        ? revokedSeconds + 1
        : currentSeconds;
    const expiresInSeconds = body.expiresInDays * 86_400;
    const token = createExternalApiToken(session.userId, {
      expiresInSeconds,
      nowSeconds,
      secret,
    });
    const expiresAt = new Date(
      (nowSeconds + expiresInSeconds) * 1000
    ).toISOString();

    return jsonNoStore(
      {
        token,
        tokenType: "Bearer",
        expiresAt,
      },
      200,
      EXTERNAL_API_HEADERS
    );
  });
}

export async function DELETE(request: Request): Promise<NextResponse> {
  return withAuthRoute(async () => {
    assertAllowedMutationOrigin(request);
    const session = await requireSession(request);
    assertRequestCsrf(request, {
      expectedSessionTokenHash: session.tokenHash,
    });
    await enforceAuthenticatedUserRateLimit({ userId: session.userId });

    const pool = getAppPool();
    const revokedAt = await revokeExternalApiTokensForUser(
      pool,
      session.userId
    );

    return jsonNoStore(
      {
        revokedAt: revokedAt.toISOString(),
      },
      200,
      EXTERNAL_API_HEADERS
    );
  });
}

function methodNotAllowed(): NextResponse {
  return methodNotAllowedResponse(["POST", "DELETE"]);
}

export const GET = methodNotAllowed;
export const HEAD = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
