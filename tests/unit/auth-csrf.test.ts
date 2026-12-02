import { describe, expect, it } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import {
  buildClearAuthCookieHeaders,
  LOCAL_CSRF_COOKIE_NAME,
  LOCAL_SESSION_COOKIE_NAME,
  readSingleCookie,
  resolveCookieProfile,
  SECURE_CSRF_COOKIE_NAME,
  SECURE_SESSION_COOKIE_NAME,
  serializeSetCookie,
} from "@/services/auth/cookies";
import {
  assertRequestCsrf,
  CSRF_PREFIX,
  CSRF_TTL_SECONDS,
  issueCsrfPair,
  verifyCsrfPair,
} from "@/services/auth/csrf";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";

const TEST_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
  CSRF_SECRET: "c".repeat(64),
  CRON_SECRET: "a".repeat(64),
  RATE_LIMIT_HMAC_SECRET: "b".repeat(64),
  INGEST_HMAC_SECRET: "d".repeat(64),
} as unknown as NodeJS.ProcessEnv;

describe("auth CSRF, cookies and Origin validation", () => {
  it("emite par CSRF radardev:csrf:v1 válido, com scope, expiração 15min e comparação constante", () => {
    const now = new Date("2026-12-01T12:00:00.000Z");
    const issued = issueCsrfPair({
      sessionTokenHash: null,
      now,
      env: TEST_ENV,
    });

    expect(issued.csrfToken.startsWith(`${CSRF_PREFIX}.`)).toBe(true);
    expect(issued.cookieValue.startsWith(`${CSRF_PREFIX}.`)).toBe(true);
    expect(issued.csrfToken).not.toBe(issued.cookieValue);
    expect(issued.maxAgeSeconds).toBe(CSRF_TTL_SECONDS);

    expect(() =>
      verifyCsrfPair({
        headerToken: issued.csrfToken,
        cookieValue: issued.cookieValue,
        expectedSessionTokenHash: null,
        now: new Date(now.getTime() + 14 * 60 * 1000),
        env: TEST_ENV,
      })
    ).not.toThrow();

    // Token pré-login (anon) não vale quando sessão está ativa
    const sessionHash = "a".repeat(64);
    expect(() =>
      verifyCsrfPair({
        headerToken: issued.csrfToken,
        cookieValue: issued.cookieValue,
        expectedSessionTokenHash: sessionHash,
        now,
        env: TEST_ENV,
      })
    ).toThrow(ForbiddenError);

    // Token de sessão A não vale em sessão B
    const sessionPairA = issueCsrfPair({
      sessionTokenHash: sessionHash,
      now,
      env: TEST_ENV,
    });
    expect(() =>
      verifyCsrfPair({
        headerToken: sessionPairA.csrfToken,
        cookieValue: sessionPairA.cookieValue,
        expectedSessionTokenHash: "b".repeat(64),
        now,
        env: TEST_ENV,
      })
    ).toThrow(ForbiddenError);

    // Token expirado após 15min falha
    expect(() =>
      verifyCsrfPair({
        headerToken: issued.csrfToken,
        cookieValue: issued.cookieValue,
        expectedSessionTokenHash: null,
        now: new Date(now.getTime() + 15 * 60 * 1000 + 1000),
        env: TEST_ENV,
      })
    ).toThrow(ForbiddenError);

    // Adulteração de MAC falha
    const tampered = `${issued.csrfToken.slice(0, -2)}AA`;
    expect(() =>
      verifyCsrfPair({
        headerToken: tampered,
        cookieValue: issued.cookieValue,
        expectedSessionTokenHash: null,
        now,
        env: TEST_ENV,
      })
    ).toThrow(ForbiddenError);
  });

  it("exige __Host- em preview/production, limpa legado e falha fechado em cookies duplicados", () => {
    const prodProfile = resolveCookieProfile({
      APP_ENV: "preview",
      APP_ORIGIN: "https://preview.radardev.example",
    } as unknown as NodeJS.ProcessEnv);
    expect(prodProfile).toEqual({
      sessionCookieName: SECURE_SESSION_COOKIE_NAME,
      csrfCookieName: SECURE_CSRF_COOKIE_NAME,
      secure: true,
    });

    const localProfile = resolveCookieProfile({
      APP_ENV: "local",
      APP_ORIGIN: "http://localhost:3000",
    } as unknown as NodeJS.ProcessEnv);
    expect(localProfile).toEqual({
      sessionCookieName: LOCAL_SESSION_COOKIE_NAME,
      csrfCookieName: LOCAL_CSRF_COOKIE_NAME,
      secure: false,
    });

    const headerStr = serializeSetCookie({
      name: SECURE_SESSION_COOKIE_NAME,
      value: "tok",
      maxAgeSeconds: 3600,
      secure: true,
    });
    expect(headerStr).toContain("HttpOnly");
    expect(headerStr).toContain("Secure");
    expect(headerStr).toContain("SameSite=Lax");
    expect(headerStr).toContain("Path=/");
    expect(headerStr).not.toContain("Domain=");

    const clears = buildClearAuthCookieHeaders(prodProfile);
    expect(clears.some((h) => h.startsWith(`${SECURE_SESSION_COOKIE_NAME}=;`))).toBe(true);
    expect(clears.some((h) => h.startsWith(`${LOCAL_SESSION_COOKIE_NAME}=;`))).toBe(true);

    // Cookies duplicados ambíguos devem falhar fechado
    const dupReq = new Request("https://preview.radardev.example/api/v1/auth/session", {
      headers: {
        cookie: `${SECURE_SESSION_COOKIE_NAME}=abc; ${SECURE_SESSION_COOKIE_NAME}=def`,
      },
    });
    expect(readSingleCookie(dupReq, SECURE_SESSION_COOKIE_NAME)).toEqual({
      ambiguous: true,
      value: null,
    });

    // Fallback portal_session ignorado em preview
    const fallbackReq = new Request("https://preview.radardev.example/api/v1/auth/session", {
      headers: {
        cookie: `${LOCAL_SESSION_COOKIE_NAME}=abc`,
      },
    });
    expect(readSingleCookie(fallbackReq, prodProfile.sessionCookieName)).toEqual({
      ambiguous: false,
      value: null,
    });

    // Duplicate CSRF cookie falha fechado
    const issued = issueCsrfPair({ sessionTokenHash: null, env: TEST_ENV });
    const dupCsrfReq = new Request("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: {
        "x-csrf-token": issued.csrfToken,
        cookie: `${LOCAL_CSRF_COOKIE_NAME}=${issued.cookieValue}; ${LOCAL_CSRF_COOKIE_NAME}=other`,
      },
    });
    expect(() =>
      assertRequestCsrf(dupCsrfReq, {
        expectedSessionTokenHash: null,
        env: TEST_ENV,
      })
    ).toThrow(ForbiddenError);
  });

  it("valida Origin === APP_ORIGIN e bloqueia Sec-Fetch-Site: cross-site", () => {
    const validReq = new Request("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(() => assertAllowedMutationOrigin(validReq, TEST_ENV)).not.toThrow();

    const cases = [
      new Request("http://localhost:3000/api/v1/auth/login", { method: "POST" }),
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { origin: "null" },
      }),
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "sec-fetch-site": "cross-site",
        },
      }),
    ];

    for (const req of cases) {
      expect(() => assertAllowedMutationOrigin(req, TEST_ENV)).toThrow(
        ForbiddenError
      );
    }
  });
});
