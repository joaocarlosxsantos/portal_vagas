import { describe, expect, it } from "vitest";
import {
  decryptUserAiKey,
  encryptUserAiKey,
  redactAiSecrets,
} from "@/services/ai/crypto";

const VALID_SECRET = "0123456789abcdef0123456789abcdef"; // 32 bytes
const OTHER_SECRET = "fedcba9876543210fedcba9876543210";
const SAMPLE_KEY = "sk-proj-test-key-1234567890-ABCD";
const AAD = { userId: "11111111-1111-4111-8111-111111111111", provider: "openai" as const };

describe("ai crypto (AES-256-GCM)", () => {
  it("faz roundtrip de cifra/decifra e gera IV aleatório por chamada", () => {
    const first = encryptUserAiKey(SAMPLE_KEY, VALID_SECRET, AAD);
    const second = encryptUserAiKey(SAMPLE_KEY, VALID_SECRET, AAD);

    expect(first.keyLast4).toBe("ABCD");
    expect(first.encryptedKey).not.toContain(SAMPLE_KEY);
    expect(first.encryptedKey).not.toBe(second.encryptedKey);

    const decrypted = decryptUserAiKey(first.encryptedKey, VALID_SECRET, AAD);
    expect(decrypted).toBe(SAMPLE_KEY);
  });

  it("rejeita payload adulterado, tag alterada, AAD diferente ou segredo errado sem vazar chave", () => {
    const { encryptedKey } = encryptUserAiKey(SAMPLE_KEY, VALID_SECRET, AAD);
    const parts = encryptedKey.split(":");
    expect(parts).toHaveLength(4);

    // Adultera primeiro caractere do ciphertext (bits significativos garantidos)
    const firstCipher = parts[3]![0];
    const tamperedCipher = `${parts[0]}:${parts[1]}:${parts[2]}:${firstCipher === "A" ? "B" : "A"}${parts[3]!.slice(1)}`;
    expect(() => decryptUserAiKey(tamperedCipher, VALID_SECRET, AAD)).toThrow();

    // Adultera primeiro caractere da tag (bits significativos garantidos)
    const firstTag = parts[2]![0];
    const tamperedTag = `${parts[0]}:${parts[1]}:${firstTag === "A" ? "B" : "A"}${parts[2]!.slice(1)}:${parts[3]}`;
    expect(() => decryptUserAiKey(tamperedTag, VALID_SECRET, AAD)).toThrow();

    // AAD de outro usuário
    expect(() =>
      decryptUserAiKey(encryptedKey, VALID_SECRET, {
        userId: "22222222-2222-4222-8222-222222222222",
        provider: "openai",
      })
    ).toThrow();

    // Segredo errado
    let caughtMessage = "";
    try {
      decryptUserAiKey(encryptedKey, OTHER_SECRET, AAD);
    } catch (err) {
      caughtMessage = err instanceof Error ? err.message : String(err);
    }
    expect(caughtMessage).not.toBe("");
    expect(caughtMessage).not.toContain(SAMPLE_KEY);
    expect(caughtMessage).not.toContain(VALID_SECRET);
    expect(caughtMessage).not.toContain(OTHER_SECRET);
  });

  it("falha fechado quando segredo tem menos de 32 bytes", () => {
    expect(() => encryptUserAiKey(SAMPLE_KEY, "short-secret", AAD)).toThrow();
  });

  it("redige chaves de API em mensagens de erro", () => {
    const raw = `Erro HTTP 401 com Bearer ${SAMPLE_KEY} e sk-ant-api03-secretvalue123456`;
    const redacted = redactAiSecrets(raw, [SAMPLE_KEY]);
    expect(redacted).not.toContain(SAMPLE_KEY);
    expect(redacted).not.toContain("sk-ant-api03-secretvalue123456");
    expect(redacted).toContain("[REDACTED]");
  });
});
