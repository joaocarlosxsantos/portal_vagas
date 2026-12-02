import { z } from "zod";

export const MIN_PASSWORD_CODE_POINTS = 15;
export const MAX_PASSWORD_CODE_POINTS = 128;
export const MAX_PASSWORD_UTF8_BYTES = 512;
export const MAX_NAME_CODE_POINTS = 100;
export const MAX_EMAIL_LENGTH = 254;

export function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const codePoint of value) {
    if (codePoint.length > 0) {
      count += 1;
    }
  }
  return count;
}

export const nameSchema = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) => !value.includes("\u0000"),
    "Nome contém caractere inválido."
  )
  .refine((value) => {
    const len = countUnicodeCodePoints(value);
    return len >= 1 && len <= MAX_NAME_CODE_POINTS;
  }, "Nome deve ter entre 1 e 100 caracteres.");

export const emailSchema = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .pipe(z.email("Informe um e-mail válido."))
  .refine(
    (value) =>
      value.length <= MAX_EMAIL_LENGTH &&
      countUnicodeCodePoints(value) <= MAX_EMAIL_LENGTH &&
      !value.includes("\u0000"),
    "E-mail excede o limite de 254 caracteres."
  );

// Sem trim, normalização ou truncamento na senha.
export const passwordSchema = z
  .string()
  .refine((value) => {
    const codePoints = countUnicodeCodePoints(value);
    return (
      codePoints >= MIN_PASSWORD_CODE_POINTS &&
      codePoints <= MAX_PASSWORD_CODE_POINTS
    );
  }, "A senha deve ter entre 15 e 128 caracteres.")
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_UTF8_BYTES,
    "A senha excede o limite de 512 bytes UTF-8."
  );

export const registerInputSchema = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginInputSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
});

export const logoutInputSchema = z.strictObject({});

export type RegisterInput = z.infer<typeof registerInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type LogoutInput = z.infer<typeof logoutInputSchema>;
