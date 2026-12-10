"use client";

import Link from "next/link";
import { useEffect } from "react";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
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
    <html lang="pt-BR">
      <head>
        <title>Erro inesperado / Unexpected error — RadarDev</title>
      </head>
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "grid",
          placeItems: "center",
          padding: "24px",
          fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif",
          backgroundColor: "#f7f7f5",
          color: "#141513",
        }}
      >
        <main
          role="alert"
          style={{
            maxWidth: "480px",
            width: "100%",
            padding: "32px 24px",
            borderRadius: "12px",
            border: "1px solid #e2e2dc",
            backgroundColor: "#ffffff",
            textAlign: "center",
          }}
        >
          <h1 style={{ margin: "0 0 12px", fontSize: "1.5rem" }}>
            Erro inesperado / Unexpected error
          </h1>
          <p style={{ margin: "0 0 16px", color: "#52544e", lineHeight: 1.5 }}>
            Ocorreu uma falha ao carregar o aplicativo. Tente novamente em
            instantes. / Something went wrong loading the app. Please try again
            shortly.
          </p>
          {digest ? (
            <p
              style={{
                margin: "0 0 20px",
                color: "#52544e",
                fontSize: "0.875rem",
              }}
            >
              Código / Reference code: {digest}
            </p>
          ) : null}
          <div
            style={{
              display: "flex",
              gap: "12px",
              justifyContent: "center",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: "10px 18px",
                borderRadius: "8px",
                border: "none",
                backgroundColor: "#0d6e4f",
                color: "#ffffff",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Tentar novamente / Try again
            </button>
            <Link
              href="/"
              style={{
                padding: "10px 18px",
                borderRadius: "8px",
                border: "1px solid #73756c",
                color: "#141513",
                textDecoration: "none",
                fontWeight: 500,
              }}
            >
              Voltar ao início / Back to home
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
