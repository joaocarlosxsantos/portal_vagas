import "server-only";

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { getSecurityEnv } from "../../lib/env.ts";
import { ForbiddenError } from "../../lib/errors.ts";
import { readSingleCookie, resolveCookieProfile } from "./cookies.ts";

export const CSRF_PREFIX = "radardev:csrf:v1";
export const CSRF_TTL_SECONDS = 15 * 60; // 15 minutos
export const CSRF_HEADER_NAME = "x-csrf-token";

const NONCE_BYTES = 32;
const NONCE_B64_LEN = 43;
const MAC_B64_LEN = 43;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const MAX_CSRF_TOKEN_LEN = 256;
const MAX_CLOCK_SKEW_SECONDS = 5;

export interface IssuedCsrfPair {
  csrfToken: string;
  cookieValue: string;
  expiresAt: Date;
  maxAgeSeconds: number;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function hmacBase64Url(secret: string, domain: string, payload: string): string {
  return createHmac("sha256", secret)
    .update(`${domain}:${payload}`, "utf8")
    .digest("base64url");
}

export function computeCsrfScopeHash(sessionTokenHash: string | null): string {
  if (!sessionTokenHash) {
    return sha256Hex("radardev:csrf-scope:anon");
  }
  return sha256Hex(`radardev:csrf-scope:session:${sessionTokenHash}`);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

interface ParsedCsrfToken {
  payload: string;
  nonce: string;
  issuedAtSec: number;
  issuedAtRaw: string;
  scopeHash: string;
  mac: string;
}

function parseCsrfTokenString(raw: string): ParsedCsrfToken | null {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_CSRF_TOKEN_LEN
  ) {
    return null;
  }

  const parts = raw.split(".");
  if (parts.length !== 5) {
    return null;
  }

  const [prefix, nonce, issuedAtRaw, scopeHash, mac] = parts;
  if (prefix !== CSRF_PREFIX) {
    return null;
  }

  if (
    nonce.length !== NONCE_B64_LEN ||
    !BASE64URL_REGEX.test(nonce) ||
    Buffer.from(nonce, "base64url").length !== NONCE_BYTES
  ) {
    return null;
  }

  if (!/^\d{1,12}$/.test(issuedAtRaw)) {
    return null;
  }
  const issuedAtSec = Number.parseInt(issuedAtRaw, 10);
  if (!Number.isSafeInteger(issuedAtSec) || issuedAtSec <= 0) {
    return null;
  }

  if (!SHA256_HEX_REGEX.test(scopeHash)) {
    return null;
  }

  if (mac.length !== MAC_B64_LEN || !BASE64URL_REGEX.test(mac)) {
    return null;
  }

  return {
    payload: `${prefix}.${nonce}.${issuedAtRaw}.${scopeHash}`,
    nonce,
    issuedAtSec,
    issuedAtRaw,
    scopeHash,
    mac,
  };
}

export function issueCsrfPair(options: {
  sessionTokenHash: string | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): IssuedCsrfPair {
  const secret = getSecurityEnv(options.env).CSRF_SECRET;
  const now = options.now ?? new Date();
  const issuedAtSec = Math.floor(now.getTime() / 1000);
  const nonce = randomBytes(NONCE_BYTES).toString("base64url");
  const scopeHash = computeCsrfScopeHash(options.sessionTokenHash);
  const payload = `${CSRF_PREFIX}.${nonce}.${issuedAtSec}.${scopeHash}`;

  const headerMac = hmacBase64Url(secret, "header", payload);
  const cookieMac = hmacBase64Url(secret, "cookie", payload);

  return {
    csrfToken: `${payload}.${headerMac}`,
    cookieValue: `${payload}.${cookieMac}`,
    expiresAt: new Date((issuedAtSec + CSRF_TTL_SECONDS) * 1000),
    maxAgeSeconds: CSRF_TTL_SECONDS,
  };
}

// Decisão (T12): token não é de uso único; reuso dentro do TTL é aceito no double-submit. Só endurecer com nonce consumido se o dono pedir.
export function verifyCsrfPair(options: {
  headerToken: string | null;
  cookieValue: string | null;
  expectedSessionTokenHash: string | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): void {
  const secret = getSecurityEnv(options.env).CSRF_SECRET;
  const now = options.now ?? new Date();
  const nowSec = Math.floor(now.getTime() / 1000);

  if (!options.headerToken || !options.cookieValue) {
    throw new ForbiddenError("Token CSRF ausente.", "csrf_invalid");
  }

  const parsedHeader = parseCsrfTokenString(options.headerToken.trim());
  const parsedCookie = parseCsrfTokenString(options.cookieValue.trim());

  if (!parsedHeader || !parsedCookie) {
    throw new ForbiddenError("Token CSRF inválido.", "csrf_invalid");
  }

  const expectedHeaderMac = hmacBase64Url(secret, "header", parsedHeader.payload);
  const expectedCookieMac = hmacBase64Url(secret, "cookie", parsedCookie.payload);

  const headerSigValid = constantTimeStringEqual(
    parsedHeader.mac,
    expectedHeaderMac
  );
  const cookieSigValid = constantTimeStringEqual(
    parsedCookie.mac,
    expectedCookieMac
  );

  if (!headerSigValid || !cookieSigValid) {
    throw new ForbiddenError("Assinatura CSRF inválida.", "csrf_invalid");
  }

  const nonceMatches = constantTimeStringEqual(
    parsedHeader.nonce,
    parsedCookie.nonce
  );
  const issuedMatches = constantTimeStringEqual(
    parsedHeader.issuedAtRaw,
    parsedCookie.issuedAtRaw
  );
  const scopeMatchesPair = constantTimeStringEqual(
    parsedHeader.scopeHash,
    parsedCookie.scopeHash
  );

  const expectedScopeHash = computeCsrfScopeHash(options.expectedSessionTokenHash);
  const scopeMatchesSession = constantTimeStringEqual(
    parsedHeader.scopeHash,
    expectedScopeHash
  );

  if (!nonceMatches || !issuedMatches || !scopeMatchesPair || !scopeMatchesSession) {
    throw new ForbiddenError(
      "Token CSRF incompatível com o contexto da sessão.",
      "csrf_invalid"
    );
  }

  if (
    parsedHeader.issuedAtSec > nowSec + MAX_CLOCK_SKEW_SECONDS ||
    nowSec >= parsedHeader.issuedAtSec + CSRF_TTL_SECONDS
  ) {
    throw new ForbiddenError("Token CSRF expirado.", "csrf_invalid");
  }
}

export function assertRequestCsrf(
  request: Request,
  options: {
    expectedSessionTokenHash: string | null;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }
): void {
  const profile = resolveCookieProfile(options.env);
  const cookieRead = readSingleCookie(request, profile.csrfCookieName);

  if (cookieRead.ambiguous) {
    throw new ForbiddenError("Cookies CSRF ambíguos.", "csrf_invalid");
  }

  const headerToken = request.headers.get(CSRF_HEADER_NAME);
  verifyCsrfPair({
    headerToken,
    cookieValue: cookieRead.value,
    expectedSessionTokenHash: options.expectedSessionTokenHash,
    now: options.now,
    env: options.env,
  });
}
