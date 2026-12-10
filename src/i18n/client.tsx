"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { ptBR, type Dictionary } from "./dictionaries/pt-BR";
import { createTranslator, type TranslatorFn } from "./translator";
import { DEFAULT_LOCALE, type Locale } from "./types";

interface I18nContextValue {
  locale: Locale;
  messages: Dictionary;
  t: TranslatorFn;
}

const DEFAULT_CONTEXT: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  messages: ptBR,
  t: createTranslator(ptBR),
};

const I18nContext = createContext<I18nContextValue>(DEFAULT_CONTEXT);

interface I18nProviderProps {
  locale: Locale;
  messages: Dictionary;
  children?: ReactNode;
}

export function I18nProvider({
  locale,
  messages,
  children,
}: I18nProviderProps) {
  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      messages,
      t: createTranslator(messages),
    }),
    [locale, messages]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function useT(): TranslatorFn {
  return useContext(I18nContext).t;
}

export function useLocale(): Locale {
  return useContext(I18nContext).locale;
}
