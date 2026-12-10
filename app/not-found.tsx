import type { Metadata } from "next";
import Link from "next/link";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);

  return {
    title: t("metadata.notFoundTitle"),
    description: t("metadata.notFoundDescription"),
  };
}

export default async function NotFound() {
  const locale = await getLocale();
  const t = getT(locale);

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
            {t("errors.notFound.title")}
          </h1>
          <p className="empty-state-text">
            {t("errors.notFound.description")}
          </p>
          <div className="landing-ctas">
            <Link href="/vagas" className="portal-btn portal-btn--primary">
              {t("errors.notFound.exploreJobs")}
            </Link>
            <Link href="/" className="portal-btn portal-btn--secondary">
              {t("errors.notFound.backHome")}
            </Link>
          </div>
        </section>
      </div>
    </main>
  );
}
