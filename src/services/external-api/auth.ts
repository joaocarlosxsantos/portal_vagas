import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import { ensureVerifiedAppPool } from "../../db/role-check.ts";
import { users, sessions } from "../../db/schema.ts";
import { enforceAuthenticatedUserRateLimit } from "../security/rate-limit.ts";

export const EXTERNAL_API_HEADERS: Record<string, string> = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

export const EXTERNAL_TOKEN_PREFIX = "radardev_v1";
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_SECRET_LENGTH = 32;

export interface ExternalTokenPayload {
  uid: string;
  iat: number;
  exp?: number;
}

export interface ExternalAuthOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export function jsonExternal(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return Response.json(data, {
    status,
    headers: { ...EXTERNAL_API_HEADERS, ...extraHeaders },
  });
}

export function unauthorizedResponse(): Response {
  return jsonExternal({ error: "unauthorized" }, 401);
}

export function internalErrorResponse(): Response {
  return jsonExternal({ error: "internal_error" }, 500);
}

export function getExternalSigningSecret(
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const secret = env.EXTERNAL_API_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    return null;
  }
  return secret;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signData(data: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(data, "utf8")
    .digest("base64url");
}

/**
 * Gera um Bearer token assinado com HMAC-SHA256 no formato `radardev_v1.<payload>.<sig>`.
 */
export function createExternalApiToken(
  userId: string,
  options?: {
    expiresInSeconds?: number;
    secret?: string;
    nowSeconds?: number;
    env?: NodeJS.ProcessEnv;
  }
): string {
  const trimmedUserId = userId.trim();
  if (!UUID_RE.test(trimmedUserId)) {
    throw new Error("userId (UUID válido) obrigatório para gerar token.");
  }

  const secret =
    options?.secret?.trim() || getExternalSigningSecret(options?.env);
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      "Defina EXTERNAL_API_SECRET com ao menos 32 caracteres para assinar tokens."
    );
  }

  const iat = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: ExternalTokenPayload = {
    uid: trimmedUserId,
    iat,
    ...(options?.expiresInSeconds && options.expiresInSeconds > 0
      ? { exp: iat + Math.floor(options.expiresInSeconds) }
      : {}),
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signingInput = `${EXTERNAL_TOKEN_PREFIX}.${payloadB64}`;
  const sigB64 = signData(signingInput, secret);
  return `${signingInput}.${sigB64}`;
}

/**
 * Valida assinatura HMAC-SHA256, formato, UUID, `iat` e expiração (se `exp` presente) de um token `radardev_v1`.
 * Retorna o payload ou `null` sem consultar o banco.
 */
export function verifySignedExternalTokenPayload(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): ExternalTokenPayload | null {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [prefix, payloadB64, sigB64] = parts;
  if (prefix !== EXTERNAL_TOKEN_PREFIX || !payloadB64 || !sigB64) return null;
  if (!BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) return null;

  const expectedSig = signData(`${prefix}.${payloadB64}`, secret);
  if (!timingSafeEqualStrings(sigB64, expectedSig)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record.uid !== "string" || !UUID_RE.test(record.uid)) {
    return null;
  }

  if (typeof record.iat !== "number" || !Number.isFinite(record.iat)) {
    return null;
  }

  if (record.exp !== undefined) {
    if (
      typeof record.exp !== "number" ||
      !Number.isFinite(record.exp) ||
      record.exp <= nowSeconds
    ) {
      return null;
    }
  }

  return {
    uid: record.uid,
    iat: record.iat,
    ...(typeof record.exp === "number" ? { exp: record.exp } : {}),
  };
}

/**
 * Valida assinatura HMAC-SHA256, formato, UUID e expiração (se `exp` presente) de um token `radardev_v1`.
 * Retorna o `userId` ou `null` sem consultar o banco.
 */
export function verifySignedExternalToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): string | null {
  return (
    verifySignedExternalTokenPayload(token, secret, nowSeconds)?.uid ?? null
  );
}

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return null;
  const token = match[1]?.trim();
  return token ? token : null;
}

function computeRevocationMarkerHash(userId: string): string {
  return crypto
    .createHash("sha256")
    .update(`api-token-revoked:${userId}`, "utf8")
    .digest("hex");
}

async function isActiveAndNotRevoked(
  userId: string,
  tokenIatSeconds: number,
  options?: ExternalAuthOptions
): Promise<boolean> {
  const env = options?.env ?? process.env;
  const pool = options?.pool ?? getAppPool(env);
  await ensureVerifiedAppPool(pool);
  const db = drizzle(pool);
  const userRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.active, true)))
    .limit(1);
  if (userRows.length !== 1) {
    return false;
  }

  const markerHash = computeRevocationMarkerHash(userId);
  const revocationRows = await db
    .select({ revokedAt: sessions.revokedAt })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.tokenHash, markerHash)))
    .limit(1);

  const revokedAt = revocationRows[0]?.revokedAt;
  if (revokedAt) {
    const revokedAtSeconds = Math.floor(revokedAt.getTime() / 1000);
    if (tokenIatSeconds <= revokedAtSeconds) {
      return false;
    }
  }

  return true;
}

/**
 * Autentica uma requisição externa via `Authorization: Bearer <token>`.
 * Falha fechado se `EXTERNAL_API_SECRET` estiver ausente/curto, se o token for inválido/expirado,
 * se o usuário não existir / estiver inativo ou se o token tiver sido revogado.
 */
export async function authenticateExternalRequest(
  request: Request,
  options?: ExternalAuthOptions
): Promise<{ userId: string } | null> {
  const env = options?.env ?? process.env;
  const secret = getExternalSigningSecret(env);
  if (!secret) return null;

  const token = extractBearerToken(request);
  if (!token) return null;

  const payload = verifySignedExternalTokenPayload(token, secret);
  if (!payload) return null;

  if (!(await isActiveAndNotRevoked(payload.uid, payload.iat, options))) {
    return null;
  }

  // Limite por usuário (60/min); lança RateLimitError, tratado pelas rotas.
  await enforceAuthenticatedUserRateLimit({ userId: payload.uid }, options);

  return { userId: payload.uid };
}
