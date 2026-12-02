import "server-only";

import { getAppEnv } from "../../lib/env.ts";
import { ConfigError } from "../../lib/errors.ts";

export const SECURE_SESSION_COOKIE_NAME = "__Host-portal_session";
export const LOCAL_SESSION_COOKIE_NAME = "portal_session";
export const SECURE_CSRF_COOKIE_NAME = "__Host-portal_csrf";
export const LOCAL_CSRF_COOKIE_NAME = "portal_csrf";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_COOKIE_VALUE_LENGTH = 1024;
const CONTROL_OR_WHITESPACE_REGEX = /[\u0000-\u0020\u007f;]/;

export interface CookieProfile {
  sessionCookieName: string;
  csrfCookieName: string;
  secure: boolean;
}

export interface CookieReadResult {
  ambiguous: boolean;
  value: string | null;
}

function isLocalHttpOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === "http:" && LOCAL_HOSTNAMES.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function resolveCookieProfile(
  env: NodeJS.ProcessEnv = process.env
): CookieProfile {
  const appEnv = getAppEnv(env);
  const originUrl = new URL(appEnv.APP_ORIGIN);

  if (appEnv.APP_ENV === "preview" || appEnv.APP_ENV === "production") {
    if (originUrl.protocol !== "https:") {
      throw new ConfigError(
        ["APP_ORIGIN"],
        "APP_ORIGIN deve usar HTTPS em ambientes preview e production."
      );
    }

    return {
      sessionCookieName: SECURE_SESSION_COOKIE_NAME,
      csrfCookieName: SECURE_CSRF_COOKIE_NAME,
      secure: true,
    };
  }

  if (originUrl.protocol === "https:") {
    return {
      sessionCookieName: SECURE_SESSION_COOKIE_NAME,
      csrfCookieName: SECURE_CSRF_COOKIE_NAME,
      secure: true,
    };
  }

  if (!isLocalHttpOrigin(appEnv.APP_ORIGIN)) {
    throw new ConfigError(
      ["APP_ORIGIN"],
      "Cookies HTTP sem Secure só são permitidos para origem local."
    );
  }

  return {
    sessionCookieName: LOCAL_SESSION_COOKIE_NAME,
    csrfCookieName: LOCAL_CSRF_COOKIE_NAME,
    secure: false,
  };
}

export function parseCookieHeader(
  cookieHeader: string | null
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (!cookieHeader || cookieHeader.trim().length === 0) {
    return result;
  }

  const parts = cookieHeader.split(";");
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) {
      continue;
    }

    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const name = part.slice(0, eqIndex).trim();
    const rawValue = part.slice(eqIndex + 1).trim();
    const list = result.get(name);
    if (list) {
      list.push(rawValue);
    } else {
      result.set(name, [rawValue]);
    }
  }

  return result;
}

export function readSingleCookie(
  request: Request,
  cookieName: string
): CookieReadResult {
  const parsed = parseCookieHeader(request.headers.get("cookie"));
  const values = parsed.get(cookieName);
  if (!values || values.length === 0) {
    return { ambiguous: false, value: null };
  }

  if (values.length > 1) {
    return { ambiguous: true, value: null };
  }

  const rawValue = values[0]!;
  if (
    rawValue.length === 0 ||
    rawValue.length > MAX_COOKIE_VALUE_LENGTH ||
    CONTROL_OR_WHITESPACE_REGEX.test(rawValue)
  ) {
    return { ambiguous: true, value: null };
  }

  return { ambiguous: false, value: rawValue };
}

export function serializeSetCookie(options: {
  name: string;
  value: string;
  maxAgeSeconds: number;
  secure: boolean;
}): string {
  const maxAge = Math.max(0, Math.floor(options.maxAgeSeconds));
  const parts = [
    `${options.name}=${options.value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];

  if (maxAge === 0) {
    parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }

  if (options.secure) {
    parts.push("Secure");
  }

  return parts.join("; ");
}

export function buildClearAuthCookieHeaders(
  profile: CookieProfile
): string[] {
  const clearEntries: Array<{ name: string; secure: boolean }> = [
    { name: SECURE_SESSION_COOKIE_NAME, secure: true },
    { name: LOCAL_SESSION_COOKIE_NAME, secure: profile.secure },
    { name: SECURE_CSRF_COOKIE_NAME, secure: true },
    { name: LOCAL_CSRF_COOKIE_NAME, secure: profile.secure },
  ];

  const seen = new Set<string>();
  const headers: string[] = [];
  for (const entry of clearEntries) {
    const key = `${entry.name}:${entry.secure}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    headers.push(
      serializeSetCookie({
        name: entry.name,
        value: "",
        maxAgeSeconds: 0,
        secure: entry.secure,
      })
    );
  }

  return headers;
}

export function appendSetCookieHeaders(
  headers: Headers,
  cookies: readonly string[]
): Headers {
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return headers;
}
