import { describe, expect, it, vi } from "vitest";
import { createAuthApiClient } from "@/lib/client/auth-api";
import {
  validateEmailField,
  validateNameField,
  validatePasswordField,
} from "@/lib/client/auth-validation";

describe("client auth validation and API client", () => {
  it("valida campos no cliente alinhados ao servidor (15-128 code points, <= 512 bytes UTF-8, sem trim na senha)", () => {
    expect(validateNameField("   ")).not.toBeNull();
    expect(validateNameField("🚀".repeat(100))).toBeNull();
    expect(validateNameField("a".repeat(101))).not.toBeNull();

    expect(validateEmailField("invalido")).not.toBeNull();
    expect(validateEmailField("  Dev.User+vagas@Example.COM ")).toBeNull();

    // 14 emojis = 28 UTF-16 units, mas 14 code points -> inválido
    expect(validatePasswordField("🚀".repeat(14))).not.toBeNull();
    expect(validatePasswordField("🚀".repeat(15))).toBeNull();
    expect(validatePasswordField("  espacos-15c  ")).toBeNull();
    expect(validatePasswordField("a".repeat(128))).toBeNull();
    expect(validatePasswordField("a".repeat(129))).not.toBeNull();
  });

  it("renova token CSRF no máximo uma vez em 403 csrf_invalid e não repete em 401/429", async () => {
    let csrfCounter = 0;
    let loginCalls = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        csrfCounter += 1;
        return new Response(
          JSON.stringify({
            csrfToken: `tok-${csrfCounter}`,
            expiresAt: "2026-12-01T23:59:00.000Z",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url === "/api/v1/auth/login") {
        loginCalls += 1;
        if (loginCalls === 1) {
          return new Response(
            JSON.stringify({
              error: { code: "csrf_invalid", message: "Token CSRF expirado." },
              requestId: "req-1",
            }),
            { status: 403, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            user: { id: "u1", name: "Ana", email: "ana@example.com" },
            session: { expiresAt: "2026-12-08T00:00:00.000Z" },
            recoveryAvailable: false,
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const client = createAuthApiClient(mockFetch as unknown as typeof fetch);
    const res = await client.login({
      email: "ana@example.com",
      password: "uma-senha-valida-15",
    });

    expect(res.ok).toBe(true);
    expect(csrfCounter).toBe(2);
    expect(loginCalls).toBe(2);
    // Cache de CSRF limpo após login bem-sucedido (rotação)
    expect(client.getCachedCsrfToken()).toBeNull();

    // 403 persistente não entra em loop infinito
    const always403 = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-x", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: { code: "csrf_invalid", message: "Token inválido." },
          requestId: "req-2",
        }),
        { status: 403, headers: { "content-type": "application/json" } }
      );
    });
    const client403 = createAuthApiClient(always403 as unknown as typeof fetch);
    const failed403 = await client403.register({
      name: "Ana",
      email: "ana@example.com",
      password: "uma-senha-valida-15",
    });
    expect(failed403.ok).toBe(false);
    expect(always403).toHaveBeenCalledTimes(4); // 2x csrf + 2x register

    // 429 retorna mensagem amigável com Retry-After sem retry automático
    const rateLimitedFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-ok", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: { code: "rate_limited", message: "Muitas tentativas." },
          requestId: "req-3",
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "45",
          },
        }
      );
    });
    const client429 = createAuthApiClient(
      rateLimitedFetch as unknown as typeof fetch
    );
    const res429 = await client429.login({
      email: "ana@example.com",
      password: "uma-senha-valida-15",
    });
    expect(res429.ok).toBe(false);
    if (!res429.ok) {
      expect(res429.status).toBe(429);
      expect(res429.retryAfterSeconds).toBe(45);
      expect(res429.message).toContain("45s");
    }
    expect(rateLimitedFetch).toHaveBeenCalledTimes(2);
  });

  it("trata falhas de logout (503, 403 csrf_invalid esgotado, erro de rede) sem mascarar sucesso e confirma 204", async () => {
    // 503 Service Unavailable
    const fetch503 = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-1", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: { code: "service_unavailable", message: "Banco indisponível." },
          requestId: "req-503",
        }),
        { status: 503, headers: { "content-type": "application/json" } }
      );
    });
    const res503 = await createAuthApiClient(
      fetch503 as unknown as typeof fetch
    ).logout();
    expect(res503.ok).toBe(false);
    if (!res503.ok) {
      expect(res503.status).toBe(503);
      expect(res503.message).toMatch(/indisponível/i);
    }

    // 403 csrf_invalid persistente esgota 1 renovação e retorna falha
    const fetch403 = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-x", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          error: { code: "csrf_invalid", message: "CSRF inválido." },
          requestId: "req-403",
        }),
        { status: 403, headers: { "content-type": "application/json" } }
      );
    });
    const res403 = await createAuthApiClient(
      fetch403 as unknown as typeof fetch
    ).logout();
    expect(res403.ok).toBe(false);
    if (!res403.ok) {
      expect(res403.status).toBe(403);
      expect(res403.code).toBe("csrf_invalid");
    }
    expect(fetch403).toHaveBeenCalledTimes(4);

    // Erro de rede
    const fetchNetErr = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-ok", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new TypeError("Failed to fetch");
    });
    const resNet = await createAuthApiClient(
      fetchNetErr as unknown as typeof fetch
    ).logout();
    expect(resNet.ok).toBe(false);
    if (!resNet.ok) {
      expect(resNet.status).toBe(0);
      expect(resNet.code).toBe("network_error");
    }

    // Sucesso 204
    const fetch204 = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/v1/auth/csrf") {
        return new Response(
          JSON.stringify({ csrfToken: "tok-ok", expiresAt: "2026-12-01T23:59:00.000Z" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(null, { status: 204 });
    });
    const client204 = createAuthApiClient(fetch204 as unknown as typeof fetch);
    const res204 = await client204.logout();
    expect(res204).toEqual({ ok: true, status: 204, data: undefined });
    expect(client204.getCachedCsrfToken()).toBeNull();
  });
});
