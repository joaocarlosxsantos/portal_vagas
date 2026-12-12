"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useT } from "@/i18n/client";

export type ThemePreference = "light" | "dark";

const THEME_COOKIE_NAME = "radardev_theme";
const ONE_YEAR_SECONDS = 31536000;

interface ThemeToggleProps {
  initialTheme: ThemePreference | null;
}

function getSystemTheme(): ThemePreference {
  if (typeof window === "undefined") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function writeThemeCookie(value: ThemePreference | null): void {
  if (typeof document === "undefined") {
    return;
  }
  const secureAttr = window.location.protocol === "https:" ? "; Secure" : "";
  if (value === null) {
    document.cookie = `${THEME_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax${secureAttr}`;
    return;
  }
  document.cookie = `${THEME_COOKIE_NAME}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secureAttr}`;
}

function applyThemeToDocument(override: ThemePreference | null): void {
  const root = document.documentElement;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (override === null) {
    root.removeAttribute("data-theme");
    if (meta) {
      meta.setAttribute("content", "light dark");
    }
    return;
  }
  root.setAttribute("data-theme", override);
  if (meta) {
    meta.setAttribute("content", override);
  }
}

export function ThemeToggle({ initialTheme }: ThemeToggleProps) {
  const t = useT();
  const [override, setOverride] = useState<ThemePreference | null>(initialTheme);

  useEffect(() => {
    applyThemeToDocument(override);
  }, [override]);

  function handleToggle(): void {
    const systemTheme = getSystemTheme();
    const currentResolved: ThemePreference = override ?? systemTheme;
    const nextTheme: ThemePreference =
      currentResolved === "dark" ? "light" : "dark";
    const nextOverride: ThemePreference | null =
      nextTheme === systemTheme ? null : nextTheme;

    setOverride(nextOverride);
    applyThemeToDocument(nextOverride);
    writeThemeCookie(nextOverride);
  }

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={handleToggle}
      aria-label={t("shell.theme.toggleAriaLabel")}
      title={t("shell.theme.toggleAriaLabel")}
      data-testid="theme-toggle"
    >
      <span className="theme-option theme-option--to-dark">
        <Moon size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="theme-toggle-text">{t("shell.theme.toDark")}</span>
      </span>
      <span className="theme-option theme-option--to-light">
        <Sun size={16} strokeWidth={1.75} aria-hidden="true" />
        <span className="theme-toggle-text">{t("shell.theme.toLight")}</span>
      </span>
    </button>
  );
}
