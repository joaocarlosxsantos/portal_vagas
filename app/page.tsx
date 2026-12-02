import Link from "next/link";
import { Info } from "lucide-react";
import { DEMO_JOBS } from "@/fixtures/demo-jobs";
import { getServerOptionalSession } from "@/services/auth/server-session";
import { DemoJobsWidget } from "@/components/landing/demo-jobs-widget";

const CONNECTED_PORTALS = [
  "Gupy",
  "Jobgether",
  "FreeHire",
  "RemoteOK",
  "Greenhouse",
  "Lever",
  "Ashby",
  "ProgramaThor",
] as const;

export default async function HomePage() {
  const session = await getServerOptionalSession();

  return (
    <main className="landing-main">
      <div className="container landing-stack">
        <div className="landing-hero-demo">
          <div className="landing-hero">
            <h1 id="conteudo-principal" tabIndex={-1} className="landing-h1">
              Todas as suas vagas de dev em um só lugar — sem preencher
              formulários por você.
            </h1>
            <p className="landing-subtitle">
              Busque em múltiplos portais com filtros técnicos reais, salve
              oportunidades e acompanhe cada candidatura no seu perfil.
            </p>

            <div className="landing-ctas">
              {session ? (
                <Link href="/vagas" className="portal-btn portal-btn--primary">
                  Ir para minhas vagas
                </Link>
              ) : (
                <Link
                  href="/cadastro"
                  className="portal-btn portal-btn--primary"
                >
                  Criar conta gratuita
                </Link>
              )}
              <a
                href="#demo-ao-vivo"
                className="portal-btn portal-btn--secondary"
              >
                Testar busca abaixo
              </a>
            </div>

            <div className="sources-strip">
              <span className="sources-strip-label">
                Fontes Tier 1 do agregador:
              </span>
              <div className="sources-strip-badges">
                {CONNECTED_PORTALS.map((portal) => (
                  <span key={portal} className="source-pill">
                    {portal}
                  </span>
                ))}
              </div>
              <p className="honest-links-note">
                <Info
                  size={14}
                  strokeWidth={1.75}
                  className="notice-icon"
                  aria-hidden="true"
                />{" "}
                Modo só links: ao clicar em Candidatar-se, registramos o status
                no seu histórico e abrimos a página oficial da vaga.
              </p>
            </div>
          </div>

          <DemoJobsWidget initialItems={DEMO_JOBS} />
        </div>

        <section className="landing-steps" aria-label="Como o RadarDev funciona">
          <div className="landing-step">
            <h2 className="landing-step-title">1. Busque com filtros de dev</h2>
            <p className="landing-step-text">
              Combine stack exata (C# e .NET sem ruído), senioridade, contrato,
              modalidade e faixa salarial.
            </p>
          </div>
          <div className="landing-step">
            <h2 className="landing-step-title">
              2. Confira o link oficial com segurança
            </h2>
            <p className="landing-step-text">
              Veja sempre o domínio HTTPS de destino antes de sair do portal e
              abra em nova aba com proteção.
            </p>
          </div>
          <div className="landing-step">
            <h2 className="landing-step-title">
              3. Acompanhe salvas e candidaturas
            </h2>
            <p className="landing-step-text">
              Salve vagas, registre links abertos e avance manualmente de
              candidatura até entrevista e proposta.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
