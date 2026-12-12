"use client";

import { useRouter } from "next/navigation";
import { Globe } from "lucide-react";
import { useLocale, useT } from "@/i18n/client";
import { LOCALE_COOKIE_NAME, type Locale } from "@/i18n/types";

const ONE_YEAR_SECONDS = 31536000;

function writeLocaleCookie(value: Locale): void {
  if (typeof document === "undefined") {
    return;
  }
  const secureAttr = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${LOCALE_COOKIE_NAME}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secureAttr}`;
}

export function LanguageToggle() {
  const router = useRouter();
  const locale = useLocale();
  const t = useT();

  function handleToggle(): void {
    const nextLocale: Locale = locale === "pt-BR" ? "en" : "pt-BR";
    writeLocaleCookie(nextLocale);
    router.refresh();
  }

  return (
    <button
      type="button"
      className="language-toggle"
      onClick={handleToggle}
      aria-label={t("shell.language.ariaLabel")}
      data-testid="language-toggle"
    >
      <Globe size={16} strokeWidth={1.75} aria-hidden="true" />
      <span className="toggle-label-compact" aria-hidden="true">
        {t("shell.language.compactLabel")}
      </span>
      <span className="toggle-label-full">
        {t("shell.language.switchLabel")}
      </span>
    </button>
  );
}
