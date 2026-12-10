import { en } from "./dictionaries/en";
import { ptBR, type Dictionary } from "./dictionaries/pt-BR";
import type { Locale } from "./types";

type NestedKeyOf<T> = T extends string
  ? never
  : {
      [K in keyof T & string]: T[K] extends string
        ? K
        : `${K}.${NestedKeyOf<T[K]>}`;
    }[keyof T & string];

export type TranslationKey = NestedKeyOf<Dictionary>;
export type TranslationParams = Record<string, string | number>;
export type TranslatorFn = (
  key: TranslationKey,
  params?: TranslationParams
) => string;

const DICTIONARIES: Record<Locale, Dictionary> = {
  "pt-BR": ptBR,
  en,
};

export function getDictionary(locale: Locale): Dictionary {
  return DICTIONARIES[locale] ?? ptBR;
}

function resolveKey(dict: Dictionary, key: TranslationKey): string {
  const parts = key.split(".");
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  return typeof current === "string" ? current : key;
}

export function createTranslator(dict: Dictionary): TranslatorFn {
  return (key: TranslationKey, params?: TranslationParams): string => {
    const template = resolveKey(dict, key);
    if (!params) {
      return template;
    }
    return template.replace(/\{(\w+)\}/g, (match, token: string) => {
      if (token in params) {
        return String(params[token]);
      }
      return match;
    });
  };
}

export function getT(locale: Locale): TranslatorFn {
  return createTranslator(getDictionary(locale));
}
