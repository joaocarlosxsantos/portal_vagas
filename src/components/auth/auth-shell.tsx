import type { ReactNode } from "react";
import Link from "next/link";
import type { AllowedNextPath } from "@/services/auth/next-path";
import "../../../app/auth.css";

interface AuthShellProps {
  activeTab: "entrar" | "cadastro";
  nextPath: AllowedNextPath;
  title: string;
  subtitle: string;
  children: ReactNode;
}

export function AuthShell({
  activeTab,
  nextPath,
  title,
  subtitle,
  children,
}: AuthShellProps) {
  const nextQuery = nextPath !== "/vagas" ? `?next=${nextPath}` : "";

  return (
    <main className="auth-main">
      <div className="container auth-wrap">
        <aside className="auth-context" aria-label="Sobre a conta RadarDev">
          <h2>Volte à sua busca.</h2>
          <p>
            As vagas salvas e o histórico de links ficam na sua conta. A
            candidatura continua no site de origem.
          </p>
          <ul className="auth-context-list">
            <li>Salve vagas e acompanhe cada etapa da candidatura.</li>
            <li>Filtre por stack, senioridade, contrato e faixa salarial.</li>
            <li>Acesse links oficiais verificados em HTTPS.</li>
          </ul>
        </aside>

        <section className="auth-card" aria-labelledby="conteudo-principal">
          <nav
            aria-label="Alternar entre entrar e criar conta"
            className="t-tabs"
            data-active={activeTab}
          >
            <span className="t-tabs-pill" aria-hidden="true" />
            <Link
              href={`/entrar${nextQuery}`}
              className="t-tab"
              aria-current={activeTab === "entrar" ? "page" : undefined}
            >
              Entrar
            </Link>
            <Link
              href={`/cadastro${nextQuery}`}
              className="t-tab"
              aria-current={activeTab === "cadastro" ? "page" : undefined}
            >
              Criar conta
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
            Nesta fase não há recuperação de senha por e-mail. Guarde sua senha
            com segurança.
          </div>
        </section>
      </div>
    </main>
  );
}
