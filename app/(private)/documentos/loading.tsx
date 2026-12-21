import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import "../../auth.css";

const SKELETON_IDS = [1, 2, 3] as const;

export default async function DocumentosLoading() {
  const locale = await getLocale();
  const t = getT(locale);

  return (
    <main id="conteudo-principal" className="portal-main">
      <div className="container portal-container">
        <div
          className="profile-skeleton-stack"
          role="status"
          aria-busy="true"
          aria-label={t("documents.loadingText")}
        >
          <span className="visually-hidden">{t("documents.loadingText")}</span>
          {SKELETON_IDS.map((cardId) => (
            <div key={cardId} className="t-skel" data-state="loading">
              <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
                <div className="t-skel-bar t-skel-bar--title" />
                <div className="t-skel-bar t-skel-bar--meta" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
