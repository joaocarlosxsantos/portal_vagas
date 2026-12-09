import { describe, expect, it } from "vitest";
import { getAppEnv, getDatabaseEnv } from "@/lib/env";
import {
  ForbiddenError,
  PayloadTooLargeError,
  UnauthorizedError,
  UnsupportedMediaTypeError,
  ValidationError,
} from "@/lib/errors";
import { resolveClientIp } from "@/lib/http/client-ip";
import { MAX_AUTH_BODY_BYTES, parseJsonBody } from "@/lib/http/json";
import {
  loginInputSchema,
  logoutInputSchema,
  registerInputSchema,
} from "@/services/auth/schemas";
import { assertVerifiedSessionContext } from "@/services/auth/session-context";

function makeJsonRequest(
  body: string | Uint8Array,
  headers: Record<string, string> = {}
): Request {
  return new Request("http://localhost:3000/api/v1/auth/register", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...headers,
    },
    body: body as BodyInit,
  });
}

describe("auth validation schemas, limits and request guards", () => {
  it("valida senha com limites exatos em pontos de código Unicode (14 rejeita, 15/128 aceita, 129 rejeita)", () => {
    const validEmail = "Dev.User+tag@Example.COM";

    // 14 emojis = 28 code units UTF-16, mas apenas 14 code points Unicode -> deve rejeitar
    const fourteenEmojis = "🚀".repeat(14);
    expect(fourteenEmojis.length).toBe(28);
    expect(
      loginInputSchema.safeParse({ email: validEmail, password: fourteenEmojis })
        .success
    ).toBe(false);

    // 15 emojis = 15 code points e 60 bytes UTF-8 -> deve aceitar
    const fifteenEmojis = "🚀".repeat(15);
    const ok15 = loginInputSchema.safeParse({
      email: `  ${validEmail}  `,
      password: fifteenEmojis,
    });
    expect(ok15.success).toBe(true);
    if (ok15.success) {
      expect(ok15.data.email).toBe("dev.user+tag@example.com");
      expect(ok15.data.password).toBe(fifteenEmojis);
    }

    // Preserva espaços na senha sem trim
    const spacedPassword = "  senha-com-espacos  ";
    const okSpaced = loginInputSchema.safeParse({
      email: validEmail,
      password: spacedPassword,
    });
    expect(okSpaced.success).toBe(true);
    if (okSpaced.success) {
      expect(okSpaced.data.password).toBe(spacedPassword);
    }

    // 128 code points exatos com 512 bytes UTF-8 -> aceita; 129 code points -> rejeita
    const max128 = "🚀".repeat(128);
    expect(Buffer.byteLength(max128, "utf8")).toBe(512);
    expect(
      loginInputSchema.safeParse({ email: validEmail, password: max128 }).success
    ).toBe(true);

    expect(
      loginInputSchema.safeParse({
        email: validEmail,
        password: "a".repeat(129),
      }).success
    ).toBe(false);
  });

  it("valida nome (1..100 pontos de código), e-mail (<= 254, trim/lowercase) e rejeita campos extras", () => {
    const ok = registerInputSchema.safeParse({
      name: `  ${"👩🏾‍💻".length > 0 ? "Ada".padEnd(10, "a") : "Ada"}  `,
      email: "  Ana.Clara+test@Example.COM ",
      password: "uma-senha-segura-15",
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.email).toBe("ana.clara+test@example.com");
    }

    // 100 emojis = 100 pontos de código (200 UTF-16 units) -> aceita
    expect(
      registerInputSchema.safeParse({
        name: "🚀".repeat(100),
        email: "ada@example.com",
        password: "uma-senha-segura-15",
      }).success
    ).toBe(true);

    // 101 pontos de código -> rejeita
    expect(
      registerInputSchema.safeParse({
        name: "a".repeat(101),
        email: "ada@example.com",
        password: "uma-senha-segura-15",
      }).success
    ).toBe(false);

    // E-mail > 254 -> rejeita
    const longLocal = "a".repeat(245);
    expect(
      registerInputSchema.safeParse({
        name: "Ada",
        email: `${longLocal}@example.com`,
        password: "uma-senha-segura-15",
      }).success
    ).toBe(false);

    // Campos extras/alternativos (como fullName ou userId) devem falhar no modo strict
    expect(
      registerInputSchema.safeParse({
        name: "Ada",
        fullName: "Ada Lovelace",
        email: "ada@example.com",
        password: "uma-senha-segura-15",
      }).success
    ).toBe(false);

    expect(logoutInputSchema.safeParse({ userId: "123" }).success).toBe(false);
    expect(logoutInputSchema.safeParse({}).success).toBe(true);
  });

  it("rejeita Content-Type não JSON (415), corpo > 8 KiB mesmo sem Content-Length (413) e JSON malformado (400)", async () => {
    const wrongTypeReq = new Request("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ email: "a@b.com", password: "a".repeat(15) }),
    });
    await expect(parseJsonBody(wrongTypeReq, loginInputSchema)).rejects.toBeInstanceOf(
      UnsupportedMediaTypeError
    );

    // Stream sem Content-Length excedendo 8 KiB
    const oversizedPayload = JSON.stringify({
      email: "a@b.com",
      password: "a".repeat(15),
      padding: "x".repeat(MAX_AUTH_BODY_BYTES),
    });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(oversizedPayload);
        controller.enqueue(bytes.subarray(0, 4096));
        controller.enqueue(bytes.subarray(4096));
        controller.close();
      },
    });
    const streamReq = new Request("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: stream,
      duplex: "half",
    } as RequestInit);

    await expect(parseJsonBody(streamReq, loginInputSchema)).rejects.toBeInstanceOf(
      PayloadTooLargeError
    );

    const malformedReq = makeJsonRequest("{invalid-json");
    await expect(parseJsonBody(malformedReq, loginInputSchema)).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("rejeita objetos forjados {userId,sessionId,expiresAt} que não passaram pela DAL", () => {
    const forged = {
      userId: "11111111-1111-4111-8111-111111111101",
      sessionId: "22222222-2222-4222-8222-222222222201",
      expiresAt: new Date(Date.now() + 60_000),
    };

    expect(() => assertVerifiedSessionContext(forged)).toThrow(UnauthorizedError);
  });

  it("resolveClientIp ignora headers em local/test e exige x-vercel-forwarded-for válido em preview/production", () => {
    const spoofedReq = new Request("http://localhost:3000/api/v1/auth/login", {
      headers: {
        "x-forwarded-for": "203.0.113.99",
        "x-vercel-forwarded-for": "203.0.113.88",
      },
    });

    expect(
      resolveClientIp(spoofedReq, {
        env: { APP_ENV: "test" } as unknown as NodeJS.ProcessEnv,
      })
    ).toBe("127.0.0.1");

    expect(
      resolveClientIp(spoofedReq, {
        env: {
          APP_ENV: "preview",
          APP_ORIGIN: "https://preview.radardev.example",
          VERCEL: "1",
        } as unknown as NodeJS.ProcessEnv,
      })
    ).toBe("203.0.113.88");

    const badPreviewReq = new Request("https://preview.radardev.example/api/v1/auth/login", {
      headers: { "x-forwarded-for": "203.0.113.99" },
    });
    expect(() =>
      resolveClientIp(badPreviewReq, {
        env: {
          APP_ENV: "production",
          APP_ORIGIN: "https://radardev.example",
        } as unknown as NodeJS.ProcessEnv,
      })
    ).toThrow(ForbiddenError);
  });

  it("valida APP_ORIGIN exata e compatibilidade TEST_DATABASE_MIGRATION_URL em env.ts", () => {
    expect(() =>
      getAppEnv({
        APP_ENV: "preview",
        APP_ORIGIN: "https://preview.example.com/",
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow();

    const db = getDatabaseEnv({
      DATABASE_URL: "postgres://app:pw@127.0.0.1:5432/radardev",
      TEST_MIGRATION_DATABASE_URL: "postgres://mig:pw@127.0.0.1:5432/radardev_test",
    } as unknown as NodeJS.ProcessEnv);
    expect(db.TEST_DATABASE_MIGRATION_URL).toContain("radardev_test");
  });
});
