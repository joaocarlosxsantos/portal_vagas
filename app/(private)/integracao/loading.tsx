import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import "../../auth.css";

const SKELETON_IDS = [1, 2] as const;

export default async function IntegracaoLoading() {
  const locale = await getLocale();
  const t = getT(locale);

  return (
    <main id="conteudo-principal" className="portal-page-main">
      <div className="container">
        <div
          className="integration-grid"
          role="status"
          aria-busy="true"
          aria-label={t("integration.loadingAria")}
        >
          <span className="visually-hidden">
            {t("integration.loadingText")}
          </span>
          {SKELETON_IDS.map((cardId) => (
            <div key={cardId} className="t-skel" data-state="loading">
              <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
                <div className="t-skel-bar t-skel-bar--title" />
                <div className="t-skel-bar t-skel-bar--meta" />
                <div className="t-skel-bar t-skel-bar--tags" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
