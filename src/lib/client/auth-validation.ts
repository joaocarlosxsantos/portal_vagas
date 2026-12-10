import { getT } from "@/i18n/translator";
import { DEFAULT_LOCALE, type Locale } from "@/i18n/types";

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

export function validateNameField(
  raw: string,
  locale: Locale = DEFAULT_LOCALE
): string | null {
  const t = getT(locale);
  const trimmed = raw.trim();
  const len = countCodePoints(trimmed);
  if (len === 0) {
    return t("auth.validation.nameRequired");
  }
  if (len > MAX_NAME_CODE_POINTS || trimmed.includes("\u0000")) {
    return t("auth.validation.nameMaxLength");
  }
  return null;
}

export function validateEmailField(
  raw: string,
  locale: Locale = DEFAULT_LOCALE
): string | null {
  const t = getT(locale);
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0) {
    return t("auth.validation.emailRequired");
  }
  if (
    normalized.length > MAX_EMAIL_LENGTH ||
    !SIMPLE_EMAIL_REGEX.test(normalized)
  ) {
    return t("auth.validation.emailInvalid");
  }
  return null;
}

export function validatePasswordField(
  raw: string,
  locale: Locale = DEFAULT_LOCALE
): string | null {
  // Nunca aplicar trim ou normalização na senha.
  const t = getT(locale);
  const codePoints = countCodePoints(raw);
  if (codePoints === 0) {
    return t("auth.validation.passwordRequired");
  }
  if (codePoints < MIN_PASSWORD_CODE_POINTS) {
    return t("auth.validation.passwordMinLength");
  }
  if (codePoints > MAX_PASSWORD_CODE_POINTS) {
    return t("auth.validation.passwordMaxLength");
  }
  if (getUtf8ByteLength(raw) > MAX_PASSWORD_UTF8_BYTES) {
    return t("auth.validation.passwordMaxBytes");
  }
  return null;
}
