import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Página não encontrada — RadarDev",
  description: "O endereço acessado não foi encontrado no RadarDev.",
};

export default function NotFound() {
  return (
    <main className="portal-page-main">
      <div className="container">
        <section
          className="empty-state-panel"
          aria-labelledby="conteudo-principal"
        >
          <h1
            id="conteudo-principal"
            tabIndex={-1}
            className="portal-page-title"
          >
            Página não encontrada
          </h1>
          <p className="empty-state-text">
            O endereço que você tentou acessar não existe ou foi removido.
          </p>
          <div className="landing-ctas">
            <Link href="/vagas" className="portal-btn portal-btn--primary">
              Explorar vagas
            </Link>
            <Link href="/" className="portal-btn portal-btn--secondary">
              Voltar ao início
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
