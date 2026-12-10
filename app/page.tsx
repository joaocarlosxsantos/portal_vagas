import type { Metadata } from "next";
import Link from "next/link";
import { Info } from "lucide-react";
import { DEMO_JOBS } from "@/fixtures/demo-jobs";
import { getServerOptionalSession } from "@/services/auth/server-session";
import { DemoJobsWidget } from "@/components/landing/demo-jobs-widget";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";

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
              <a
                href="#demo-ao-vivo"
                className="portal-btn portal-btn--secondary"
              >
                {t("landing.ctaTryDemo")}
              </a>
            </div>

            <div className="sources-strip">
              <span className="sources-strip-label">
                {t("landing.sourcesLabel")}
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
                {t("landing.honestLinksNote")}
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
