import { redirect } from "next/navigation";
import { Info } from "lucide-react";
import { LogoutButton } from "@/components/logout-button";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

const SKELETON_CARDS = [1, 2, 3, 4, 5] as const;

export default async function VagasShellPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/vagas");
  }

  return (
    <main className="main-content">
      <div className="container jobs-shell-container">
        <div className="jobs-shell-header">
          <div>
            <h1
              id="conteudo-principal"
              tabIndex={-1}
              className="jobs-shell-title"
            >
              Explorar vagas
            </h1>
            <p className="jobs-shell-subtitle">
              Sessão ativa para {session.user.name} ({session.user.email}).
            </p>
          </div>
          <LogoutButton className="nav-link nav-link--secondary" />
        </div>

        <div className="notice-banner" role="note">
          <Info
            size={18}
            strokeWidth={1.75}
            className="notice-icon"
            aria-hidden="true"
          />
          <span>
            Painel protegido em preparação (PR-05): a autenticação já está
            ativa, e o catálogo de vagas com filtros entra na próxima entrega
            (PR-06).
          </span>
        </div>

        <div className="jobs-shell-layout">
          <aside
            className="jobs-filter-placeholder"
            aria-label="Filtros em preparação"
          >
            <div className="t-skel-bar t-skel-bar--meta" />
            <div className="t-skel-bar" />
            <div className="t-skel-bar t-skel-bar--tags" />
            <div className="t-skel-bar" />
          </aside>

          <section
            aria-label="Lista de vagas em carregamento"
            className="jobs-skel-list"
          >
            {SKELETON_CARDS.map((cardId) => (
              <div
                key={cardId}
                className="t-skel"
                data-state="loading"
                data-testid="vaga-skeleton"
              >
                <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
                  <div className="t-skel-bar t-skel-bar--title" />
                  <div className="t-skel-bar t-skel-bar--meta" />
                  <div className="t-skel-bar t-skel-bar--tags" />
                </div>
              </div>
            ))}
          </section>
        </div>
      </div>
    </main>
  );
}
