export const MIN_PASSWORD_CODE_POINTS = 15;
export const MAX_PASSWORD_CODE_POINTS = 128;
export const MAX_PASSWORD_UTF8_BYTES = 512;
export const MAX_NAME_CODE_POINTS = 100;
export const MAX_EMAIL_LENGTH = 254;

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const textEncoder = new TextEncoder();

export function countCodePoints(value: string): number {
  let count = 0;
  for (const ch of value) {
    if (ch.length > 0) {
      count += 1;
    }
  }
  return count;
}

export function getUtf8ByteLength(value: string): number {
  return textEncoder.encode(value).byteLength;
}

export function validateNameField(raw: string): string | null {
  const trimmed = raw.trim();
  const len = countCodePoints(trimmed);
  if (len === 0) {
    return "Informe seu nome completo.";
  }
  if (len > MAX_NAME_CODE_POINTS || trimmed.includes("\u0000")) {
    return "O nome deve ter no máximo 100 caracteres.";
  }
  return null;
}

export function validateEmailField(raw: string): string | null {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0) {
    return "Informe seu endereço de e-mail.";
  }
  if (
    normalized.length > MAX_EMAIL_LENGTH ||
    !SIMPLE_EMAIL_REGEX.test(normalized)
  ) {
    return "Formato de e-mail inválido. Verifique se há '@' e domínio (ex: nome@dominio.com).";
  }
  return null;
}

export function validatePasswordField(raw: string): string | null {
  // Nunca aplicar trim ou normalização na senha.
  const codePoints = countCodePoints(raw);
  if (codePoints === 0) {
    return "Informe sua senha (mínimo de 15 caracteres).";
  }
  if (codePoints < MIN_PASSWORD_CODE_POINTS) {
    return "A senha precisa ter pelo menos 15 caracteres.";
  }
  if (codePoints > MAX_PASSWORD_CODE_POINTS) {
    return "A senha deve ter no máximo 128 caracteres.";
  }
  if (getUtf8ByteLength(raw) > MAX_PASSWORD_UTF8_BYTES) {
    return "A senha excede o limite de 512 bytes UTF-8.";
  }
  return null;
}
