import type { ReactNode } from "react";
import Link from "next/link";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import type { AllowedNextPath } from "@/services/auth/next-path";
import "../../../app/auth.css";

interface AuthShellProps {
  activeTab: "entrar" | "cadastro";
  nextPath: AllowedNextPath;
  title: string;
  subtitle: string;
  children: ReactNode;
}

export async function AuthShell({
  activeTab,
  nextPath,
  title,
  subtitle,
  children,
}: AuthShellProps) {
  const locale = await getLocale();
  const t = getT(locale);
  const nextQuery = nextPath !== "/vagas" ? `?next=${nextPath}` : "";

  return (
    <main className="auth-main">
      <div className="container auth-wrap">
        <aside className="auth-context" aria-label={t("auth.asideAriaLabel")}>
          <h2>{t("auth.asideTitle")}</h2>
          <p>{t("auth.asideBody")}</p>
          <ul className="auth-context-list">
            <li>{t("auth.asideBullets.one")}</li>
            <li>{t("auth.asideBullets.two")}</li>
            <li>{t("auth.asideBullets.three")}</li>
          </ul>
        </aside>

        <section className="auth-card" aria-labelledby="conteudo-principal">
          <nav
            aria-label={t("auth.tabsAriaLabel")}
            className="t-tabs"
            data-active={activeTab}
          >
            <span className="t-tabs-pill" aria-hidden="true" />
            <Link
              href={`/entrar${nextQuery}`}
              className="t-tab"
              aria-current={activeTab === "entrar" ? "page" : undefined}
            >
              {t("auth.tabLogin")}
            </Link>
            <Link
              href={`/cadastro${nextQuery}`}
              className="t-tab"
              aria-current={activeTab === "cadastro" ? "page" : undefined}
            >
              {t("auth.tabRegister")}
            </Link>
          </nav>

          <div className="t-stagger is-shown">
            <h1
              id="conteudo-principal"
              tabIndex={-1}
              className="t-stagger-line t-stagger-line--1"
            >
              {title}
            </h1>
            <p className="t-stagger-line t-stagger-line--2">{subtitle}</p>
          </div>

          {children}

          <div className="auth-phase1-notice" role="note">
            {t("auth.phase1Notice")}
          </div>
        </section>
      </div>
    </main>
  );
}
