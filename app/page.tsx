import type { Metadata } from "next";
import Link from "next/link";
import { Info } from "lucide-react";
import { DEMO_JOBS } from "@/fixtures/demo-jobs";
import { getServerOptionalSession } from "@/services/auth/server-session";
import { DemoJobsWidget } from "@/components/landing/demo-jobs-widget";

const CONNECTED_PORTALS = [
  "Gupy",
  "Jobgether",
  "Freehire",
  "GitHub Issues BR",
  "Remote OK",
  "Himalayas",
  "Jobicy",
  "ProgramaThor",
] as const;

const HOME_TITLE = "RadarDev — Portal de vagas para desenvolvedores";
const HOME_DESCRIPTION =
  "Agregador de vagas para desenvolvedores em modo só links com filtros técnicos e rastreamento pessoal de candidaturas.";

export const metadata: Metadata = {
  title: HOME_TITLE,
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "RadarDev",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: "/",
  },
  twitter: {
    card: "summary",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
  },
};

export default async function HomePage() {
  const session = await getServerOptionalSession();

  return (
    <main className="landing-main">
      <div className="container landing-stack">
        <div className="landing-hero-demo">
          <div className="landing-hero">
            <h1 id="conteudo-principal" tabIndex={-1} className="landing-h1">
              Vagas de desenvolvimento, com filtros técnicos.
            </h1>
            <p className="landing-subtitle">
              Pesquise por stack, nível, contrato ou formato de trabalho. Salve
              uma oportunidade e volte ao seu histórico quando precisar.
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
                  Criar conta
                </Link>
              )}
              <a
                href="#demo-ao-vivo"
                className="portal-btn portal-btn--secondary"
              >
                Testar a demonstração
              </a>
            </div>

            <div className="sources-strip">
              <span className="sources-strip-label">
                Fontes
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
                A candidatura acontece no site de origem. Os resultados abaixo
                são exemplos para testar os filtros.
              </p>
            </div>
          </div>

          <DemoJobsWidget initialItems={DEMO_JOBS} />
        </div>

        <section className="landing-steps" aria-labelledby="landing-steps-title">
          <h2 id="landing-steps-title" className="landing-steps-heading">
            Sobre a busca
          </h2>
          <ol className="landing-steps-list">
          <li className="landing-step">
            <span className="landing-step-num" aria-hidden="true">01</span>
            <h3 className="landing-step-title">Busque com filtros de desenvolvimento</h3>
            <p className="landing-step-text">
              Combine stack exata (C# e .NET sem ruído), senioridade, contrato,
              modalidade e faixa salarial.
            </p>
          </li>
          <li className="landing-step">
            <span className="landing-step-num" aria-hidden="true">02</span>
            <h3 className="landing-step-title">
              Confira o endereço da vaga
            </h3>
            <p className="landing-step-text">
              Veja sempre o domínio HTTPS de destino antes de sair do portal e
              abra em nova aba com proteção.
            </p>
          </li>
          <li className="landing-step">
            <span className="landing-step-num" aria-hidden="true">03</span>
            <h3 className="landing-step-title">
              Volte ao seu histórico
            </h3>
            <p className="landing-step-text">
              Salve vagas, registre links abertos e avance manualmente de
              candidatura até entrevista e proposta.
            </p>
          </li>
          </ol>
        </section>
      </div>
    </main>
  );
}
