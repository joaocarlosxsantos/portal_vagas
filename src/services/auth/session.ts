import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import {
  revokeSessionByTokenHash,
  SESSION_ABSOLUTE_TTL_SECONDS,
  validateAndTouchSession,
} from "../../db/repositories/sessions.ts";
import { ensureVerifiedAppPool } from "../../db/role-check.ts";
import type { VerifiedSessionContext } from "../../db/contracts.ts";
import { UnauthorizedError, ValidationError } from "../../lib/errors.ts";
import { resolveClientIp } from "../../lib/http/client-ip.ts";
import { emptyNoStore, jsonNoStore, parseJsonBody } from "../../lib/http/json.ts";
import { enforceCsrfRateLimit } from "../security/rate-limit.ts";
import {
  appendSetCookieHeaders,
  buildClearAuthCookieHeaders,
  readSingleCookie,
  resolveCookieProfile,
  serializeSetCookie,
} from "./cookies.ts";
import { assertRequestCsrf, issueCsrfPair } from "./csrf.ts";
import { assertAllowedMutationOrigin } from "./origin.ts";
import { logoutInputSchema } from "./schemas.ts";
import { issueVerifiedSessionContext } from "./session-context.ts";

const SESSION_TOKEN_BYTES = 32;
const SESSION_TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function computeSessionCookieMaxAgeSeconds(
  expiresAt: Date,
  now: Date
): number {
  const remaining = Math.floor((expiresAt.getTime() - now.getTime()) / 1000);
  if (remaining <= 0) {
    return 0;
  }
  return Math.min(SESSION_ABSOLUTE_TTL_SECONDS, remaining);
}

export interface SessionCookieLookup {
  status: "missing" | "ambiguous" | "invalid_format" | "present";
  rawToken: string | null;
  tokenHash: string | null;
}

export function inspectSessionCookie(
  request: Request,
  env: NodeJS.ProcessEnv = process.env
): SessionCookieLookup {
  const profile = resolveCookieProfile(env);
  const cookieRead = readSingleCookie(request, profile.sessionCookieName);

  if (cookieRead.ambiguous) {
    return { status: "ambiguous", rawToken: null, tokenHash: null };
  }

  if (!cookieRead.value) {
    return { status: "missing", rawToken: null, tokenHash: null };
  }

  if (!SESSION_TOKEN_REGEX.test(cookieRead.value)) {
    return { status: "invalid_format", rawToken: null, tokenHash: null };
  }

  return {
    status: "present",
    rawToken: cookieRead.value,
    tokenHash: hashSessionToken(cookieRead.value),
  };
}

export async function resolveOptionalSession(
  request: Request,
  options?: {
    pool?: Pool;
    env?: NodeJS.ProcessEnv;
    failOnAmbiguous?: boolean;
  }
): Promise<VerifiedSessionContext | null> {
  const env = options?.env ?? process.env;
  const pool = options?.pool ?? getAppPool(env);
  await ensureVerifiedAppPool(pool);

  const lookup = inspectSessionCookie(request, env);
  if (lookup.status === "ambiguous") {
    if (options?.failOnAmbiguous) {
      throw new UnauthorizedError("Cookies de sessão ambíguos.");
    }
    return null;
  }

  if (lookup.status !== "present" || !lookup.tokenHash) {
    return null;
  }

  const row = await validateAndTouchSession(pool, lookup.tokenHash);
  if (!row) {
    return null;
  }

  return issueVerifiedSessionContext({
    user: {
      id: row.userId,
      name: row.userName,
      email: row.userEmail,
    },
    sessionId: row.sessionId,
    expiresAt: row.expiresAt,
    lastSeenAt: row.lastSeenAt,
    tokenHash: lookup.tokenHash,
    dbNow: row.dbNow,
  });
}

export interface AuthRouteDeps {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
  clientIp?: string;
}

export async function handleGetCsrfRequest(
  request: Request,
  deps?: AuthRouteDeps
) {
  const url = new URL(request.url);
  if (url.search.length > 0) {
    throw new ValidationError("Parâmetros de consulta não são aceitos.");
  }

  const env = deps?.env ?? process.env;
  const pool = deps?.pool ?? getAppPool(env);
  const clientIp = resolveClientIp(request, { env, testIp: deps?.clientIp });

  await enforceCsrfRateLimit({ clientIp }, { pool, env });

  const activeSession = await resolveOptionalSession(request, {
    pool,
    env,
    failOnAmbiguous: true,
  });

  const csrf = issueCsrfPair({
    sessionTokenHash: activeSession?.tokenHash ?? null,
    env,
  });

  const profile = resolveCookieProfile(env);
  const headers = appendSetCookieHeaders(new Headers(), [
    serializeSetCookie({
      name: profile.csrfCookieName,
      value: csrf.cookieValue,
      maxAgeSeconds: csrf.maxAgeSeconds,
      secure: profile.secure,
    }),
  ]);

  return jsonNoStore(
    {
      csrfToken: csrf.csrfToken,
      expiresAt: csrf.expiresAt.toISOString(),
    },
    200,
    headers
  );
}

export async function handleGetSessionRequest(
  request: Request,
  deps?: AuthRouteDeps
) {
  const url = new URL(request.url);
  if (url.search.length > 0) {
    throw new ValidationError("Parâmetros de consulta não são aceitos.");
  }

  const env = deps?.env ?? process.env;
  const context = await resolveOptionalSession(request, {
    pool: deps?.pool,
    env,
    failOnAmbiguous: true,
  });

  if (!context) {
    throw new UnauthorizedError("Sessão ausente ou expirada.");
  }

  return jsonNoStore(
    {
      user: {
        id: context.user.id,
        name: context.user.name,
        email: context.user.email,
      },
      session: {
        expiresAt: context.expiresAt.toISOString(),
      },
      recoveryAvailable: false,
      emailVerified: false,
    },
    200
  );
}

export async function handleLogoutRequest(
  request: Request,
  deps?: AuthRouteDeps
) {
  const env = deps?.env ?? process.env;
  const pool = deps?.pool ?? getAppPool(env);

  assertAllowedMutationOrigin(request, env);

  const activeSession = await resolveOptionalSession(request, {
    pool,
    env,
    failOnAmbiguous: true,
  });

  assertRequestCsrf(request, {
    expectedSessionTokenHash: activeSession?.tokenHash ?? null,
    env,
  });

  await parseJsonBody(request, logoutInputSchema);

  if (activeSession) {
    await revokeSessionByTokenHash(pool, activeSession.tokenHash);
  }

  const profile = resolveCookieProfile(env);
  const headers = appendSetCookieHeaders(
    new Headers(),
    buildClearAuthCookieHeaders(profile)
  );

  return emptyNoStore(204, headers);
}
