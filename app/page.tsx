import { Info } from "lucide-react";

export default function HomePage() {
  return (
    <main className="main-content">
      <div className="container shell-grid">
        <section className="hero-block" aria-labelledby="conteudo-principal">
          <h1 id="conteudo-principal" tabIndex={-1} className="hero-title">
            RadarDev — Portal de vagas para desenvolvedores
          </h1>
          <p className="hero-subtitle">
            Estrutura inicial em preparação para busca multi-fonte em modo só
            links e acompanhamento pessoal de candidaturas.
          </p>
        </section>

        <div className="notice-banner" role="note">
          <Info
            size={18}
            strokeWidth={1.75}
            className="notice-icon"
            aria-hidden="true"
          />
          <span>
            Ambiente base (PR-01): autenticação, banco de dados e conectores de
            fontes de vagas ainda não estão habilitados nesta etapa.
          </span>
        </div>

        <section
          className="blueprint-panel"
          aria-labelledby="titulo-escopo-base"
        >
          <div className="blueprint-header">
            <h2 id="titulo-escopo-base" className="blueprint-title">
              Estado da plataforma
            </h2>
            <span className="mono-badge">PR-01 · Base</span>
          </div>
          <ul className="blueprint-list">
            <li className="blueprint-row">
              <span className="blueprint-label">Temas e acessibilidade</span>
              <p className="blueprint-value">
                Suporte nativo a Light e Dark seguindo a preferência do sistema
                ou alternador persistido por cookie no mesmo host.
              </p>
            </li>
            <li className="blueprint-row">
              <span className="blueprint-label">Healthcheck operacional</span>
              <p className="blueprint-value">
                Endpoint <code className="mono-inline">GET /api/v1/health</code>{" "}
                ativo sem dependências externas.
              </p>
            </li>
            <li className="blueprint-row">
              <span className="blueprint-label">Próximas entregas</span>
              <p className="blueprint-value">
                Modelagem PostgreSQL com isolamento por usuário, autenticação e
                adaptadores em modo só links.
              </p>
            </li>
          </ul>
        </section>
      </div>
    </main>
  );
}
