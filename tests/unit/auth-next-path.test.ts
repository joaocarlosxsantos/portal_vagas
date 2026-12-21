import { describe, expect, it } from "vitest";
import {
  DEFAULT_NEXT_PATH,
  parseStrictNextPath,
  resolveNextPathFromQuery,
  sanitizeNextPath,
} from "@/services/auth/next-path";

describe("auth strict next path validator", () => {
  it("aceita estritamente /vagas, /candidaturas, /integracao, /perfil e /documentos", () => {
    expect(parseStrictNextPath("/vagas")).toBe("/vagas");
    expect(parseStrictNextPath("/candidaturas")).toBe("/candidaturas");
    expect(parseStrictNextPath("/integracao")).toBe("/integracao");
    expect(parseStrictNextPath("/perfil")).toBe("/perfil");
    expect(parseStrictNextPath("/documentos")).toBe("/documentos");
    expect(sanitizeNextPath("/candidaturas")).toBe("/candidaturas");
    expect(sanitizeNextPath("/integracao")).toBe("/integracao");
    expect(sanitizeNextPath("/perfil")).toBe("/perfil");
    expect(sanitizeNextPath("/documentos")).toBe("/documentos");
    expect(resolveNextPathFromQuery("?next=/candidaturas")).toBe("/candidaturas");
    expect(resolveNextPathFromQuery("?next=/integracao")).toBe("/integracao");
    expect(resolveNextPathFromQuery("?next=/perfil")).toBe("/perfil");
    expect(resolveNextPathFromQuery("?next=/documentos")).toBe("/documentos");
    expect(resolveNextPathFromQuery("")).toBe(DEFAULT_NEXT_PATH);
  });

  it("rejeita URLs absolutas, //, backslash, controle, percent-encoding, query/fragment e caminhos fora da allowlist", () => {
    const malicious = [
      "https://evil.example/vagas",
      "http://localhost:3000/vagas",
      "//evil.example",
      "///evil.example",
      "/\\evil.example",
      "\\vagas",
      "%2Fvagas",
      "%252Fvagas",
      "/%76agas",
      "/vagas?foo=1",
      "/vagas#frag",
      "/vagas\n",
      "/vagas\r",
      "/vagas\u0000",
      "/minhas-candidaturas",
      "/vagas/123",
      "/",
      "/entrar",
      "javascript:alert(1)",
      "",
      null,
      undefined,
      123,
    ];

    for (const candidate of malicious) {
      expect(parseStrictNextPath(candidate)).toBeNull();
      expect(sanitizeNextPath(candidate)).toBe(DEFAULT_NEXT_PATH);
    }

    // Query string com percent-encoding ou parâmetro duplicado deve voltar para /vagas
    expect(resolveNextPathFromQuery("?next=%2Fvagas")).toBe(DEFAULT_NEXT_PATH);
    expect(resolveNextPathFromQuery("?next=%252Fvagas")).toBe(DEFAULT_NEXT_PATH);
    expect(resolveNextPathFromQuery("?next=%2Fcandidaturas")).toBe(
      DEFAULT_NEXT_PATH
    );
    expect(resolveNextPathFromQuery("?next=/candidaturas&next=//evil.com")).toBe(
      DEFAULT_NEXT_PATH
    );
    expect(resolveNextPathFromQuery("?next=/vagas&next=/candidaturas")).toBe(
      DEFAULT_NEXT_PATH
    );
  });
});
