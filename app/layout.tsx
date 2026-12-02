import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { Terminal } from "lucide-react";
import { ThemeToggle, type ThemePreference } from "@/components/theme-toggle";
import "./globals.css";

export const metadata: Metadata = {
  title: "RadarDev — Portal de vagas para desenvolvedores",
  description:
    "Agregador de vagas para desenvolvedores em modo só links com rastreamento de candidaturas.",
};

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

  return (
    <html
      lang="pt-BR"
      data-theme={initialTheme ?? undefined}
      suppressHydrationWarning={false}
    >
      <head>
        <meta name="color-scheme" content={initialTheme ?? "light dark"} />
      </head>
      <body>
        <a href="#conteudo-principal" className="skip-link visually-hidden">
          Pular para o conteúdo principal
        </a>
        <header className="site-header">
          <div className="container header-inner">
            <Link href="/" className="brand">
              <Terminal
                size={20}
                strokeWidth={2}
                className="brand-icon"
                aria-hidden="true"
              />
              <span>RadarDev</span>
            </Link>
            <div className="header-actions">
              <ThemeToggle initialTheme={initialTheme} />
            </div>
          </div>
        </header>
        {children}
        <footer className="site-footer">
          <div className="container">
            <p className="footer-text">
              RadarDev · Base inicial (PR-01). Autenticação, banco de dados e
              fontes externas ainda estão em preparação.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
