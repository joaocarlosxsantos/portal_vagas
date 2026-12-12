import type { Metadata } from "next";
import Link from "next/link";
import { Info } from "lucide-react";
import { DEMO_JOBS } from "@/fixtures/demo-jobs";
import { getServerOptionalSession } from "@/services/auth/server-session";
import { DemoJobsWidget, TryDemoButton } from "@/components/landing/demo-jobs-widget";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  const title = t("metadata.siteTitle");
  const description = t("metadata.siteDescription");

  return {
    title,
    description,
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      locale: locale === "pt-BR" ? "pt_BR" : "en_US",
      siteName: "RadarDev",
      title,
      description,
      url: "/",
    },
    twitter: {
      card: "summary",
      title,
      description,
    },
  };
}

export default async function HomePage() {
  const locale = await getLocale();
  const t = getT(locale);
  const session = await getServerOptionalSession();

  return (
    <main className="landing-main">
      <div className="container landing-stack">
        <div className="landing-hero-demo">
          <div className="landing-hero">
            <h1 id="conteudo-principal" tabIndex={-1} className="landing-h1">
              {t("landing.heroTitle")}
            </h1>
            <p className="landing-subtitle">{t("landing.heroSubtitle")}</p>

            <div className="landing-ctas">
              {session ? (
                <Link href="/vagas" className="portal-btn portal-btn--primary">
                  {t("landing.ctaGoToJobs")}
                </Link>
              ) : (
                <Link
                  href="/cadastro"
                  className="portal-btn portal-btn--primary"
                >
                  {t("landing.ctaCreateAccount")}
                </Link>
              )}
              <TryDemoButton label={t("landing.ctaTryDemo")} />
            </div>

            <div className="sources-strip">
              <p className="sources-strip-line">
                <span className="sources-strip-label">
                  {t("landing.sourcesLabel")}:
                </span>{" "}
                <span>{t("landing.sourcesSummary")}</span>
              </p>
              <p className="honest-links-note">
                <Info
                  size={14}
                  strokeWidth={1.75}
                  className="notice-icon"
                  aria-hidden="true"
                />
                <span>{t("landing.honestLinksNote")}</span>
              </p>
            </div>
          </div>

          <DemoJobsWidget initialItems={DEMO_JOBS} />
        </div>

        <section className="landing-steps" aria-labelledby="landing-steps-title">
          <h2 id="landing-steps-title" className="landing-steps-heading">
            {t("landing.stepsTitle")}
          </h2>
          <ol className="landing-steps-list">
            <li className="landing-step">
              <span className="landing-step-num" aria-hidden="true">01</span>
              <h3 className="landing-step-title">
                {t("landing.steps.oneTitle")}
              </h3>
              <p className="landing-step-text">{t("landing.steps.oneText")}</p>
            </li>
            <li className="landing-step">
              <span className="landing-step-num" aria-hidden="true">02</span>
              <h3 className="landing-step-title">
                {t("landing.steps.twoTitle")}
              </h3>
              <p className="landing-step-text">{t("landing.steps.twoText")}</p>
            </li>
            <li className="landing-step">
              <span className="landing-step-num" aria-hidden="true">03</span>
              <h3 className="landing-step-title">
                {t("landing.steps.threeTitle")}
              </h3>
              <p className="landing-step-text">
                {t("landing.steps.threeText")}
              </p>
            </li>
          </ol>
        </section>
      </div>
    </main>
  );
}
