import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { ConfigError, ValidationError } from "@/lib/errors";
import type { AiProvider } from "@/services/ai/schemas";

const CIPHER_VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const HKDF_SALT = Buffer.from("radardev-byok-salt-v1", "utf8");
const HKDF_INFO = Buffer.from("user_ai_credentials:v1", "utf8");

export interface AiKeyAadContext {
  userId: string;
  provider: AiProvider;
}

function deriveKey(secret: string): Buffer {
  if (Buffer.byteLength(secret, "utf8") < 32 || secret.trim().length < 32) {
    throw new ConfigError(
      ["AI_KEY_ENCRYPTION_SECRET"],
      "Chave de cifra do servidor inválida (mínimo 32 bytes)."
    );
  }
  const derived = hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    HKDF_SALT,
    HKDF_INFO,
    KEY_BYTES
  );
  return Buffer.from(derived);
}

function buildAad(context: AiKeyAadContext): Buffer {
  return Buffer.from(
    `${CIPHER_VERSION}:${context.userId}:${context.provider}`,
    "utf8"
  );
}

export function encryptUserAiKey(
  plaintextApiKey: string,
  serverSecret: string,
  context: AiKeyAadContext
): { encryptedKey: string; keyLast4: string } {
  const trimmed = plaintextApiKey.trim();
  if (trimmed.length < 16 || trimmed.length > 512 || /[\r\n\0]/.test(trimmed)) {
    throw new ValidationError("Chave de API em formato inválido.");
  }

  const key = deriveKey(serverSecret);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(buildAad(context));

  const ciphertext = Buffer.concat([
    cipher.update(trimmed, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return {
    encryptedKey: [
      CIPHER_VERSION,
      iv.toString("base64url"),
      tag.toString("base64url"),
      ciphertext.toString("base64url"),
    ].join(":"),
    keyLast4: trimmed.slice(-4),
  };
}

export function decryptUserAiKey(
  encryptedPayload: string,
  serverSecret: string,
  context: AiKeyAadContext
): string {
  const parts = encryptedPayload.split(":");
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new ValidationError("Credencial cifrada em formato inválido.");
  }

  const [, ivB64, tagB64, cipherB64] = parts;
  if (!ivB64 || !tagB64 || !cipherB64) {
    throw new ValidationError("Credencial cifrada incompleta.");
  }

  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(cipherB64, "base64url");

  if (
    iv.length !== IV_BYTES ||
    tag.length !== TAG_BYTES ||
    ciphertext.length === 0
  ) {
    throw new ValidationError("Credencial cifrada corrompida.");
  }

  const key = deriveKey(serverSecret);
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(buildAad(context));
    decipher.setAuthTag(tag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");

    if (!plaintext) {
      throw new Error("Empty decrypted key");
    }
    return plaintext;
  } catch {
    throw new ValidationError(
      "Não foi possível decifrar a chave de API armazenada. Cadastre a chave novamente."
    );
  }
}

export function redactAiSecrets(
  message: string,
  extraSecrets: readonly string[] = []
): string {
  let sanitized = message;
  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      sanitized = sanitized.split(trimmed).join("[REDACTED]");
    }
  }
  sanitized = sanitized
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
  return sanitized;
}
