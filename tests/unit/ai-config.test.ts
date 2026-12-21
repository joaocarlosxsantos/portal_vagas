import { describe, expect, it } from "vitest";
import {
  assertAiFeaturesEnabled,
  getAiEncryptionSecret,
  isAiFeaturesEnabled,
} from "@/services/ai/config";

describe("ai config & feature flag", () => {
  it("mantém AI_FEATURES_ENABLED desligada por padrão e para valores diferentes de 'true'", () => {
    expect(isAiFeaturesEnabled({})).toBe(false);
    expect(isAiFeaturesEnabled({ AI_FEATURES_ENABLED: "" })).toBe(false);
    expect(isAiFeaturesEnabled({ AI_FEATURES_ENABLED: "false" })).toBe(false);
    expect(isAiFeaturesEnabled({ AI_FEATURES_ENABLED: "1" })).toBe(false);
    expect(isAiFeaturesEnabled({ AI_FEATURES_ENABLED: "TRUE" })).toBe(false);
    expect(isAiFeaturesEnabled({ AI_FEATURES_ENABLED: "true" })).toBe(true);
  });

  it("não exige AI_KEY_ENCRYPTION_SECRET quando a flag está desligada", () => {
    expect(() => assertAiFeaturesEnabled({})).toThrow();
  });

  it("falha fechado quando AI_FEATURES_ENABLED=true sem AI_KEY_ENCRYPTION_SECRET válido (>=32 bytes)", () => {
    expect(() =>
      getAiEncryptionSecret({ AI_FEATURES_ENABLED: "true" })
    ).toThrow();
    expect(() =>
      getAiEncryptionSecret({
        AI_FEATURES_ENABLED: "true",
        AI_KEY_ENCRYPTION_SECRET: "too-short",
      })
    ).toThrow();
    expect(
      getAiEncryptionSecret({
        AI_FEATURES_ENABLED: "true",
        AI_KEY_ENCRYPTION_SECRET: "0123456789abcdef0123456789abcdef",
      })
    ).toBe("0123456789abcdef0123456789abcdef");
  });
});
