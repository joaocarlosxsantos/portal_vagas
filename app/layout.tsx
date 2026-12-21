import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { LanguageToggle } from "@/components/language-toggle";
import { LogoutButton } from "@/components/logout-button";
import { HeaderNavLink, MobileNav } from "@/components/mobile-nav";
import { PulseTracker } from "@/components/pulse-tracker";
import { ThemeToggle, type ThemePreference } from "@/components/theme-toggle";
import { I18nProvider } from "@/i18n/client";
import { getLocale } from "@/i18n/server";
import { getDictionary, getT } from "@/i18n/translator";
import { getAppEnv } from "@/lib/env";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "./globals.css";
import "./portal.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "600"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);

  return {
    metadataBase: new URL(getAppEnv().APP_ORIGIN),
    title: t("metadata.siteTitle"),
    description: t("metadata.siteDescription"),
  };
}

const THEME_COOKIE_NAME = "radardev_theme";

function parseThemeCookie(value: string | undefined): ThemePreference | null {
  if (value === "light" || value === "dark") {
    return value;
  }
  return null;
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const cookieStore = await cookies();
  const initialTheme = parseThemeCookie(cookieStore.get(THEME_COOKIE_NAME)?.value);
  const locale = await getLocale();
  const messages = getDictionary(locale);
  const t = getT(locale);
  const session = await getServerOptionalSession();

  return (
    <html
      lang={locale}
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
      data-theme={initialTheme ?? undefined}
      suppressHydrationWarning={false}
    >
      <head>
        <meta name="color-scheme" content={initialTheme ?? "light dark"} />
      </head>
      <body>
        <I18nProvider locale={locale} messages={messages}>
          <PulseTracker />
          <a href="#conteudo-principal" className="skip-link visually-hidden">
            {t("shell.skipToContent")}
          </a>
          <header className="site-header">
            <div className="container header-inner">
              <Link href={session ? "/vagas" : "/"} className="brand">
                <svg
                  className="brand-icon"
                  width="28"
                  height="28"
                  viewBox="0 0 32 32"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect width="32" height="32" rx="8" fill="var(--primary)" />
                  <path
                    d="M12 10L6.5 16L12 22"
                    stroke="var(--text-on-primary)"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M20 10L25.5 16L20 22"
                    stroke="var(--text-on-primary)"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle cx="16" cy="16" r="2.2" fill="var(--brand-dot)" />
                </svg>
                <span>RadarDev</span>
              </Link>
              <div className="header-actions">
                <MobileNav>
                  {session ? (
                    <>
                      <HeaderNavLink
                        href="/vagas"
                        className="nav-link nav-link--secondary"
                      >
                        {t("shell.nav.exploreJobs")}
                      </HeaderNavLink>
                      <HeaderNavLink
                        href="/candidaturas"
                        className="nav-link nav-link--secondary"
                      >
                        {t("shell.nav.myApplications")}
                      </HeaderNavLink>
                      <HeaderNavLink
                        href="/integracao"
                        className="nav-link nav-link--secondary"
                      >
                        {t("shell.nav.botIntegration")}
                      </HeaderNavLink>
                      <HeaderNavLink
                        href="/perfil"
                        className="nav-link nav-link--secondary"
                      >
                        {t("shell.nav.profile")}
                      </HeaderNavLink>
                      <LogoutButton />
                    </>
                  ) : (
                    <>
                      <HeaderNavLink
                        href="/entrar"
                        className="nav-link nav-link--secondary"
                      >
                        {t("shell.nav.login")}
                      </HeaderNavLink>
                      <HeaderNavLink
                        href="/cadastro"
                        className="nav-link nav-link--primary"
                      >
                        {t("shell.nav.register")}
                      </HeaderNavLink>
                    </>
                  )}
                  <div className="header-nav-utilities">
                    <LanguageToggle />
                    <ThemeToggle initialTheme={initialTheme} />
                  </div>
                </MobileNav>
              </div>
            </div>
          </header>
          {children}
          <footer className="site-footer">
            <div className="container footer-inner">
              <p className="footer-text">{t("shell.footer.text")}</p>
              <nav
                aria-label={t("shell.footer.linksAriaLabel")}
                className="footer-links"
              >
                <Link href="/#demo-ao-vivo" className="footer-link">
                  {t("shell.footer.liveDemo")}
                </Link>
                <Link href="/vagas" className="footer-link">
                  {t("shell.footer.exploreJobs")}
                </Link>
                <Link href="/candidaturas" className="footer-link">
                  {t("shell.footer.myApplications")}
                </Link>
              </nav>
            </div>
          </footer>
        </I18nProvider>
      </body>
    </html>
  );
}
