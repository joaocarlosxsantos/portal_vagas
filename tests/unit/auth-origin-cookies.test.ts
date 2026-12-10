import { describe, expect, it } from "vitest";
import { ConfigError, ForbiddenError } from "@/lib/errors";
import {
  appendSetCookieHeaders,
  buildClearAuthCookieHeaders,
  LOCAL_CSRF_COOKIE_NAME,
  LOCAL_SESSION_COOKIE_NAME,
  parseCookieHeader,
  readSingleCookie,
  resolveCookieProfile,
  SECURE_CSRF_COOKIE_NAME,
  SECURE_SESSION_COOKIE_NAME,
  serializeSetCookie,
} from "@/services/auth/cookies";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";

const LOCAL_ENV = {
  APP_ENV: "local",
  APP_ORIGIN: "http://localhost:3000",
} as unknown as NodeJS.ProcessEnv;

describe("src/services/auth/origin.ts", () => {
  it("aceita Origin exata com Sec-Fetch-Site same-origin, same-site, none ou ausente", () => {
    for (const secFetchSite of ["same-origin", "same-site", "none", undefined]) {
      const headers = new Headers({ origin: "http://localhost:3000" });
      if (secFetchSite) {
        headers.set("sec-fetch-site", secFetchSite);
      }
      const req = new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers,
      });
      expect(() => assertAllowedMutationOrigin(req, LOCAL_ENV)).not.toThrow();
    }
  });

  it("rejeita Sec-Fetch-Site: cross-site mesmo com Origin válida (case-insensitive e com espaços)", () => {
    for (const value of ["cross-site", "CROSS-SITE", " cross-site "]) {
      const req = new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "sec-fetch-site": value,
        },
      });
      expect(() => assertAllowedMutationOrigin(req, LOCAL_ENV)).toThrow(
        ForbiddenError
      );
    }
  });

  it("rejeita Origin ausente, 'null' ou divergente (esquema, host, porta ou barra final)", () => {
    const invalidOrigins: Array<string | null> = [
      null,
      "null",
      "https://localhost:3000",
      "http://localhost:3001",
      "http://127.0.0.1:3000",
      "http://localhost:3000/",
      "https://evil.example",
    ];

    for (const origin of invalidOrigins) {
      const headers = new Headers();
      if (origin !== null) {
        headers.set("origin", origin);
      }
      const req = new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers,
      });
      expect(() => assertAllowedMutationOrigin(req, LOCAL_ENV)).toThrow(
        ForbiddenError
      );
    }
  });
});

describe("src/services/auth/cookies.ts", () => {
  it("exige HTTPS e prefixo __Host- em preview/production, e permite HTTP apenas em origem local", () => {
    for (const appEnv of ["preview", "production"] as const) {
      expect(
        resolveCookieProfile({
          APP_ENV: appEnv,
          APP_ORIGIN: "https://radardev.example",
        } as unknown as NodeJS.ProcessEnv)
      ).toEqual({
        sessionCookieName: SECURE_SESSION_COOKIE_NAME,
        csrfCookieName: SECURE_CSRF_COOKIE_NAME,
        secure: true,
      });

      expect(() =>
        resolveCookieProfile({
          APP_ENV: appEnv,
          APP_ORIGIN: "http://localhost:3000",
        } as unknown as NodeJS.ProcessEnv)
      ).toThrow(ConfigError);
    }

    expect(
      resolveCookieProfile({
        APP_ENV: "local",
        APP_ORIGIN: "https://local.radardev.example",
      } as unknown as NodeJS.ProcessEnv)
    ).toEqual({
      sessionCookieName: SECURE_SESSION_COOKIE_NAME,
      csrfCookieName: SECURE_CSRF_COOKIE_NAME,
      secure: true,
    });

    for (const localOrigin of [
      "http://localhost:3000",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
    ]) {
      expect(
        resolveCookieProfile({
          APP_ENV: "local",
          APP_ORIGIN: localOrigin,
        } as unknown as NodeJS.ProcessEnv)
      ).toEqual({
        sessionCookieName: LOCAL_SESSION_COOKIE_NAME,
        csrfCookieName: LOCAL_CSRF_COOKIE_NAME,
        secure: false,
      });
    }

    expect(() =>
      resolveCookieProfile({
        APP_ENV: "local",
        APP_ORIGIN: "http://example.com",
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ConfigError);
  });

  it("faz parse de Cookie header ignorando segmentos inválidos e preservando duplicatas", () => {
    expect(parseCookieHeader(null).size).toBe(0);
    expect(parseCookieHeader("   ").size).toBe(0);

    const parsed = parseCookieHeader(
      " ; invalid; =emptyName; a=1; b=two=2; a=3 "
    );
    expect(parsed.get("a")).toEqual(["1", "3"]);
    expect(parsed.get("b")).toEqual(["two=2"]);
    expect(parsed.has("invalid")).toBe(false);
  });

  it("falha fechado (ambiguous: true) para cookies duplicados, vazios, longos ou com caracteres de controle", () => {
    const makeReq = (cookie?: string) =>
      new Request("https://radardev.example/api/v1/auth/session", {
        headers: cookie ? { cookie } : {},
      });

    expect(readSingleCookie(makeReq(), SECURE_SESSION_COOKIE_NAME)).toEqual({
      ambiguous: false,
      value: null,
    });

    expect(
      readSingleCookie(
        makeReq(`${SECURE_SESSION_COOKIE_NAME}=v1; ${SECURE_SESSION_COOKIE_NAME}=v2`),
        SECURE_SESSION_COOKIE_NAME
      )
    ).toEqual({ ambiguous: true, value: null });

    expect(
      readSingleCookie(
        makeReq(`${SECURE_SESSION_COOKIE_NAME}=`),
        SECURE_SESSION_COOKIE_NAME
      )
    ).toEqual({ ambiguous: true, value: null });

    expect(
      readSingleCookie(
        makeReq(`${SECURE_SESSION_COOKIE_NAME}=${"x".repeat(1025)}`),
        SECURE_SESSION_COOKIE_NAME
      )
    ).toEqual({ ambiguous: true, value: null });

    expect(
      readSingleCookie(
        makeReq(`${SECURE_SESSION_COOKIE_NAME}=abc def`),
        SECURE_SESSION_COOKIE_NAME
      )
    ).toEqual({ ambiguous: true, value: null });

    expect(
      readSingleCookie(
        makeReq(`${SECURE_SESSION_COOKIE_NAME}=valid-token-123`),
        SECURE_SESSION_COOKIE_NAME
      )
    ).toEqual({ ambiguous: false, value: "valid-token-123" });
  });

  it("serializa Set-Cookie com flags de segurança e limpa cookies __Host- e locais", () => {
    const expired = serializeSetCookie({
      name: LOCAL_SESSION_COOKIE_NAME,
      value: "",
      maxAgeSeconds: -10,
      secure: false,
    });
    expect(expired).toContain("Max-Age=0");
    expect(expired).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(expired).not.toContain("Secure");

    const secureActive = serializeSetCookie({
      name: SECURE_SESSION_COOKIE_NAME,
      value: "tok",
      maxAgeSeconds: 60,
      secure: true,
    });
    expect(secureActive).toContain("Secure");
    expect(secureActive).toContain("HttpOnly");
    expect(secureActive).toContain("SameSite=Lax");
    expect(secureActive).toContain("Path=/");
    expect(secureActive).not.toContain("Expires=");

    const profile = resolveCookieProfile(LOCAL_ENV);
    const clears = buildClearAuthCookieHeaders(profile);
    expect(clears).toHaveLength(4);
    const headers = appendSetCookieHeaders(new Headers(), clears);
    expect(headers.getSetCookie()).toHaveLength(4);
  });
});
