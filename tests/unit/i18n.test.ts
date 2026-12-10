import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieMap = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { LanguageToggle } from "@/components/language-toggle";
import { I18nProvider } from "@/i18n/client";
import { en } from "@/i18n/dictionaries/en";
import { ptBR } from "@/i18n/dictionaries/pt-BR";
import { getLocale } from "@/i18n/server";
import { getDictionary, getT } from "@/i18n/translator";
import { LOCALE_COOKIE_NAME, parseLocaleCookie } from "@/i18n/types";

function collectKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      keys.push(path);
    } else if (value && typeof value === "object") {
      keys.push(...collectKeys(value as Record<string, unknown>, path));
    }
  }
  return keys.sort();
}

describe("i18n infrastructure", () => {
  beforeEach(() => {
    cookieMap.clear();
  });

  it("parseLocaleCookie e getLocale retornam pt-BR como fallback para ausente ou inválido e aceitam en", async () => {
    expect(parseLocaleCookie(undefined)).toBe("pt-BR");
    expect(parseLocaleCookie("")).toBe("pt-BR");
    expect(parseLocaleCookie("es")).toBe("pt-BR");
    expect(parseLocaleCookie("en-US")).toBe("pt-BR");
    expect(parseLocaleCookie("pt-BR")).toBe("pt-BR");
    expect(parseLocaleCookie("en")).toBe("en");

    expect(await getLocale()).toBe("pt-BR");

    cookieMap.set(LOCALE_COOKIE_NAME, "fr");
    expect(await getLocale()).toBe("pt-BR");

    cookieMap.set(LOCALE_COOKIE_NAME, "en");
    expect(await getLocale()).toBe("en");

    cookieMap.set(LOCALE_COOKIE_NAME, "pt-BR");
    expect(await getLocale()).toBe("pt-BR");
  });

  it("mantém paridade exata de chaves e strings não vazias entre pt-BR e en", () => {
    const ptKeys = collectKeys(ptBR as unknown as Record<string, unknown>);
    const enKeys = collectKeys(en as unknown as Record<string, unknown>);

    expect(enKeys).toEqual(ptKeys);

    const tPt = getT("pt-BR");
    const tEn = getT("en");
    for (const key of ptKeys) {
      expect(tPt(key as Parameters<typeof tPt>[0]).trim().length).toBeGreaterThan(0);
      expect(tEn(key as Parameters<typeof tEn>[0]).trim().length).toBeGreaterThan(0);
    }
  });

  it("interpola parâmetros corretamente e renderiza LanguageToggle com aria-label traduzido", () => {
    expect(getT("pt-BR")("errors.pageError.referenceCode", { digest: "abc" })).toBe(
      "Código de referência: abc"
    );
    expect(getT("en")("errors.pageError.referenceCode", { digest: "abc" })).toBe(
      "Reference code: abc"
    );

    const htmlPt = renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale: "pt-BR", messages: getDictionary("pt-BR") },
        createElement(LanguageToggle)
      )
    );
    expect(htmlPt).toContain('data-testid="language-toggle"');
    expect(htmlPt).toContain('aria-label="Mudar idioma para inglês"');
    expect(htmlPt).toContain("English");

    const htmlEn = renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale: "en", messages: getDictionary("en") },
        createElement(LanguageToggle)
      )
    );
    expect(htmlEn).toContain('aria-label="Switch language to Portuguese"');
    expect(htmlEn).toContain("Português");
  });
});
