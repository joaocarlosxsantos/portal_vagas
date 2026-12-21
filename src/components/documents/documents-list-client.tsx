"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Plus } from "lucide-react";
import { useLocale, useT } from "@/i18n/client";
import { documentsApiClient } from "@/lib/client/documents-api";
import { formatFullDateTimePtBr } from "@/lib/client/jobs-format";
import type { DocumentDto, DocumentKind } from "@/services/documents/schemas";

export function DocumentsListClient() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [items, setItems] = useState<DocumentDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingKind, setCreatingKind] = useState<DocumentKind | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void documentsApiClient.listDocuments().then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        setErrorMessage(res.message);
        return;
      }
      setItems(res.data.documents);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleGenerateGeneral(kind: DocumentKind) {
    if (creatingKind) return;
    setCreatingKind(kind);
    setErrorMessage(null);

    const res = await documentsApiClient.generateDocument({
      kind,
      jobId: null,
      locale,
    });
    setCreatingKind(null);

    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }

    router.push(`/documentos/${res.data.document.id}`);
  }

  return (
    <main id="conteudo-principal" className="portal-main">
      <div className="container portal-container">
        <div className="portal-page-header">
          <div className="portal-page-header-text">
            <h1 className="portal-page-title">{t("documents.listTitle")}</h1>
            <p className="portal-page-subtitle">
              {t("documents.listSubtitle")}
            </p>
          </div>
          <div className="portal-page-actions">
            <button
              type="button"
              className="portal-btn portal-btn--primary"
              disabled={creatingKind !== null}
              onClick={() => void handleGenerateGeneral("resume")}
            >
              <Plus size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t("documents.newResumeButton")}</span>
            </button>
            <button
              type="button"
              className="portal-btn portal-btn--secondary"
              disabled={creatingKind !== null}
              onClick={() => void handleGenerateGeneral("cover_letter")}
            >
              <Plus size={15} strokeWidth={2} aria-hidden="true" />
              <span>{t("documents.newCoverLetterButton")}</span>
            </button>
          </div>
        </div>

        {errorMessage ? (
          <div className="portal-alert" role="alert">
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {loading ? (
          <div className="portal-loading-inline" role="status">
            <span>{t("documents.loadingText")}</span>
          </div>
        ) : items.length === 0 ? (
          <section className="portal-empty-state">
            <h2 className="portal-empty-title">{t("documents.emptyTitle")}</h2>
            <p className="portal-empty-text">{t("documents.emptyText")}</p>
            <div className="portal-page-actions">
              <Link href="/vagas" className="portal-btn portal-btn--primary">
                {t("documents.backToJobs")}
              </Link>
              <Link
                href="/candidaturas"
                className="portal-btn portal-btn--secondary"
              >
                {t("documents.backToApplications")}
              </Link>
            </div>
          </section>
        ) : (
          <div className="doc-list-grid">
            {items.map((item) => (
              <Link
                key={item.id}
                href={`/documentos/${item.id}`}
                className="doc-list-card"
                data-testid="document-list-card"
              >
                <div className="doc-list-card-top">
                  <span className="source-pill">
                    {item.kind === "resume"
                      ? t("documents.kindResume")
                      : t("documents.kindCoverLetter")}
                  </span>
                  <span className="status-pill">
                    {t("documents.versionBadge", { version: item.version })}
                  </span>
                </div>
                <h2 className="doc-list-card-title">
                  <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{item.title}</span>
                </h2>
                <p className="doc-list-card-meta">
                  {t("documents.updatedAtLabel", {
                    date: formatFullDateTimePtBr(item.updatedAt, locale),
                  })}
                </p>
              </Link>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
