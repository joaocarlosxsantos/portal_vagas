"use client";

import Link from "next/link";
import { useEffect } from "react";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const digest =
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <main className="portal-page-main">
      <div className="container">
        <section
          className="empty-state-panel"
          role="alert"
          aria-labelledby="conteudo-principal"
        >
          <h1
            id="conteudo-principal"
            tabIndex={-1}
            className="portal-page-title"
          >
            Algo deu errado
          </h1>
          <p className="empty-state-text">
            Não foi possível carregar esta página no momento. Tente novamente
            ou volte para a página inicial.
          </p>
          {digest ? (
            <p className="empty-state-text">Código de referência: {digest}</p>
          ) : null}
          <div className="landing-ctas">
            <button
              type="button"
              className="portal-btn portal-btn--primary"
              onClick={() => reset()}
            >
              Tentar novamente
            </button>
            <Link href="/" className="portal-btn portal-btn--secondary">
              Voltar ao início
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
