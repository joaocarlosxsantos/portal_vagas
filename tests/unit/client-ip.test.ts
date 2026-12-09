import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import { resolveClientIp } from "@/lib/http/client-ip";

function requestWith(headers: Record<string, string> = {}): Request {
  return new Request("https://radardev.example/api/v1/auth/login", {
    method: "POST",
    headers,
  });
}

describe("resolveClientIp", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("ambiente Vercel (VERCEL=1, produção)", () => {
    beforeEach(() => {
      vi.stubEnv("APP_ENV", "production");
      vi.stubEnv("VERCEL", "1");
    });

    it("usa o primeiro IP válido de x-vercel-forwarded-for", () => {
      const ip = resolveClientIp(
        requestWith({ "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1" })
      );
      expect(ip).toBe("203.0.113.7");
    });

    it("rejeita cabeçalho com entrada que não é IP", () => {
      expect(() =>
        resolveClientIp(requestWith({ "x-vercel-forwarded-for": "not-an-ip, 10.0.0.1" }))
      ).toThrow(ForbiddenError);
    });

    it("rejeita quando o cabeçalho está ausente", () => {
      expect(() => resolveClientIp(requestWith())).toThrow(ForbiddenError);
    });
  });

  describe("fora da Vercel (VERCEL ausente)", () => {
    beforeEach(() => {
      vi.stubEnv("APP_ENV", "production");
      vi.stubEnv("VERCEL", "");
    });

    it("ignora x-vercel-forwarded-forjado e falha fechado", () => {
      expect(() =>
        resolveClientIp(requestWith({ "x-vercel-forwarded-for": "198.51.100.9" }))
      ).toThrow(ForbiddenError);
    });
  });

  describe("ambiente local/test", () => {
    beforeEach(() => {
      vi.stubEnv("APP_ENV", "local");
      vi.stubEnv("VERCEL", "");
    });

    it("retorna 127.0.0.1 e ignora cabeçalhos encaminhados", () => {
      expect(
        resolveClientIp(requestWith({ "x-vercel-forwarded-for": "198.51.100.9" }))
      ).toBe("127.0.0.1");
    });

    it("aceita testIp válido", () => {
      expect(resolveClientIp(requestWith(), { testIp: " 192.0.2.10 " })).toBe(
        "192.0.2.10"
      );
    });

    it("rejeita testIp inválido", () => {
      expect(() => resolveClientIp(requestWith(), { testIp: "999.1.1.1" })).toThrow(
        ForbiddenError
      );
    });
  });
});
