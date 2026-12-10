export type Locale = "pt-BR" | "en";

export const DEFAULT_LOCALE: Locale = "pt-BR";
export const LOCALE_COOKIE_NAME = "radardev_lang";

export function isLocale(value: string | undefined): value is Locale {
  return value === "pt-BR" || value === "en";
}

export function parseLocaleCookie(value: string | undefined): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}
