import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import "../../../auth.css";

export default async function DocumentoDetailLoading() {
  const locale = await getLocale();
  const t = getT(locale);

  return (
    <main id="conteudo-principal" className="portal-main">
      <div className="container portal-container">
        <div className="portal-loading-inline" role="status" aria-busy="true">
          <span>{t("documents.loadingText")}</span>
        </div>
      </div>
    </main>
  );
}
