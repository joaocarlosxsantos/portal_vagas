import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import "../../auth.css";

const SKELETON_IDS = [1, 2, 3, 4, 5] as const;

export default async function CandidaturasLoading() {
  const locale = await getLocale();
  const t = getT(locale);

  return (
    <main className="portal-page-main">
      <div className="container">
        <div
          className="jobs-cards-list"
          role="status"
          aria-busy="true"
          aria-label={t("applications.loadingAria")}
        >
          <span className="visually-hidden">
            {t("applications.loadingText")}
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
