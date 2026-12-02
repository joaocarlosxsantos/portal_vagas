import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { Terminal } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
import { ThemeToggle, type ThemePreference } from "@/components/theme-toggle";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "./globals.css";
import "./portal.css";

export const metadata: Metadata = {
  title: "RadarDev — Portal de vagas para desenvolvedores",
  description:
    "Agregador de vagas para desenvolvedores em modo só links com filtros técnicos e rastreamento pessoal de candidaturas.",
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
  const session = await getServerOptionalSession();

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
            <Link href={session ? "/vagas" : "/"} className="brand">
              <Terminal
                size={20}
                strokeWidth={2}
                className="brand-icon"
                aria-hidden="true"
              />
              <span>RadarDev</span>
            </Link>
            <div className="header-actions">
              <nav aria-label="Navegação principal" className="header-nav">
                {session ? (
                  <>
                    <Link href="/vagas" className="nav-link nav-link--secondary">
                      Explorar vagas
                    </Link>
                    <Link
                      href="/candidaturas"
                      className="nav-link nav-link--secondary"
                    >
                      Minhas Candidaturas
                    </Link>
                    <LogoutButton />
                  </>
                ) : (
                  <>
                    <Link
                      href="/#demo-ao-vivo"
                      className="nav-link nav-link--secondary header-demo-link"
                    >
                      Demo ao vivo
                    </Link>
                    <Link href="/entrar" className="nav-link nav-link--secondary">
                      Entrar
                    </Link>
                    <Link href="/cadastro" className="nav-link nav-link--primary">
                      Criar conta
                    </Link>
                  </>
                )}
              </nav>
              <ThemeToggle initialTheme={initialTheme} />
            </div>
          </div>
        </header>
        {children}
        <footer className="site-footer">
          <div className="container footer-inner">
            <p className="footer-text">
              RadarDev · Modo só links com histórico pessoal isolado. Descrições
              externas pertencem às fontes originais; confira sempre o domínio
              oficial antes de enviar seus dados.
            </p>
            <nav aria-label="Links do rodapé" className="footer-links">
              <Link href="/#demo-ao-vivo" className="footer-link">
                Demo ao vivo
              </Link>
              <Link href="/vagas" className="footer-link">
                Explorar vagas
              </Link>
              <Link href="/candidaturas" className="footer-link">
                Minhas Candidaturas
              </Link>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
