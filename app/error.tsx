"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useT } from "@/i18n/client";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  const t = useT();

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
            {t("errors.pageError.title")}
          </h1>
          <p className="empty-state-text">
            {t("errors.pageError.description")}
          </p>
          {digest ? (
            <p className="empty-state-text">
              {t("errors.pageError.referenceCode", { digest })}
            </p>
          ) : null}
          <div className="landing-ctas">
            <button
              type="button"
              className="portal-btn portal-btn--primary"
              onClick={() => reset()}
            >
              {t("errors.pageError.tryAgain")}
            </button>
            <Link href="/" className="portal-btn portal-btn--secondary">
              {t("errors.pageError.backHome")}
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
