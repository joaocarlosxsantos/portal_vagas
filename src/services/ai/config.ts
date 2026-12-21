import { ConfigError, NotFoundError } from "@/lib/errors";

export function isAiFeaturesEnabled(
  source: Record<string, string | undefined> = process.env
): boolean {
  return source.AI_FEATURES_ENABLED === "true";
}

export function assertAiFeaturesEnabled(
  source: Record<string, string | undefined> = process.env
): void {
  if (!isAiFeaturesEnabled(source)) {
    throw new NotFoundError(
      "Recursos de IA opcionais estão desativados neste ambiente."
    );
  }
}

export function getAiEncryptionSecret(
  source: Record<string, string | undefined> = process.env
): string {
  assertAiFeaturesEnabled(source);

  const secret = source.AI_KEY_ENCRYPTION_SECRET ?? "";
  if (Buffer.byteLength(secret, "utf8") < 32 || secret.trim().length < 32) {
    throw new ConfigError(
      ["AI_KEY_ENCRYPTION_SECRET"],
      "Configuração inválida: AI_KEY_ENCRYPTION_SECRET deve possuir ao menos 32 bytes quando AI_FEATURES_ENABLED=true."
    );
  }

  return secret;
}
