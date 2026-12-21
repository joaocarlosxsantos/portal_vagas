"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  FileText,
  Printer,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useLocale, useT } from "@/i18n/client";
import { aiApiClient } from "@/lib/client/ai-api";
import { documentsApiClient } from "@/lib/client/documents-api";
import type {
  AiCredentialStatusDto,
  AiProvider,
} from "@/services/ai/schemas";
import {
  DOCUMENT_LIMITS,
  type DocumentDto,
} from "@/services/documents/schemas";
import { MarkdownPreview } from "@/components/documents/markdown-preview";

interface DocumentEditorClientProps {
  documentId: string;
  aiFeaturesEnabled?: boolean;
}

export function DocumentEditorClient({
  documentId,
  aiFeaturesEnabled = false,
}: DocumentEditorClientProps) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [doc, setDoc] = useState<DocumentDto | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [aiCredentials, setAiCredentials] = useState<AiCredentialStatusDto[]>(
    []
  );
  const [aiProvider, setAiProvider] = useState<AiProvider>("openai");
  const [improving, setImproving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void documentsApiClient.getDocument(documentId).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok) {
        if (res.status === 404 || res.status === 400) {
          setNotFound(true);
        } else {
          setErrorMessage(res.message);
        }
        return;
      }
      setDoc(res.data.document);
      setTitle(res.data.document.title);
      setContent(res.data.document.content);
    });
    return () => {
      cancelled = true;
    };
  }, [documentId]);

  useEffect(() => {
    if (!aiFeaturesEnabled) return;
    let cancelled = false;
    void aiApiClient.getCredentials().then((res) => {
      if (cancelled || !res.ok) return;
      setAiCredentials(res.data.credentials);
      if (res.data.provider) {
        setAiProvider(res.data.provider);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [aiFeaturesEnabled]);

  async function handleAiImprove() {
    if (!doc || improving || !aiFeaturesEnabled) return;
    setImproving(true);
    setErrorMessage(null);
    setSaveMessage(null);

    const res = await aiApiClient.improveDocument(doc.id, {
      provider: aiProvider,
      locale: locale === "en" ? "en" : "pt-BR",
    });
    setImproving(false);

    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }

    setDoc(res.data.document);
    setTitle(res.data.document.title);
    setContent(res.data.document.content);
    setSaveMessage(
      t("ai.improveSuccess", { version: res.data.document.version })
    );
  }

  async function handleSave() {
    if (!doc || saving) return;
    setSaving(true);
    setErrorMessage(null);
    setSaveMessage(null);

    const res = await documentsApiClient.updateDocument(doc.id, {
      title: title.trim(),
      content,
    });
    setSaving(false);

    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }

    setDoc(res.data.document);
    setTitle(res.data.document.title);
    setContent(res.data.document.content);
    setSaveMessage(
      t("documents.savedStatus", { version: res.data.document.version })
    );
  }

  async function handleDelete() {
    if (!doc || deleting) return;
    setDeleting(true);
    setErrorMessage(null);

    const res = await documentsApiClient.deleteDocument(doc.id);
    setDeleting(false);

    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }

    router.push("/documentos");
  }

  if (loading) {
    return (
      <main id="conteudo-principal" className="portal-main">
        <div className="container portal-container">
          <div className="portal-loading-inline" role="status">
            <span>{t("documents.loadingText")}</span>
          </div>
        </div>
      </main>
    );
  }

  if (notFound || !doc) {
    return (
      <main id="conteudo-principal" className="portal-main">
        <div className="container portal-container">
          <section className="portal-empty-state">
            <h1 className="portal-empty-title">{t("documents.notFoundTitle")}</h1>
            <p className="portal-empty-text">
              {errorMessage ?? t("documents.notFoundText")}
            </p>
            <div className="portal-page-actions">
              <Link href="/documentos" className="portal-btn portal-btn--primary">
                {t("documents.backToList")}
              </Link>
              <Link href="/vagas" className="portal-btn portal-btn--secondary">
                {t("documents.backToJobs")}
              </Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  const kindLabel =
    doc.kind === "resume"
      ? t("documents.kindResume")
      : t("documents.kindCoverLetter");

  return (
    <main id="conteudo-principal" className="portal-main doc-page-main">
      <div className="container portal-container">
        <div className="portal-page-header doc-no-print">
          <div className="portal-page-header-text">
            <div className="doc-breadcrumbs">
              <Link href="/documentos" className="doc-back-link">
                <ArrowLeft size={15} strokeWidth={2} aria-hidden="true" />
                <span>{t("documents.backToList")}</span>
              </Link>
              <span className="source-pill">{kindLabel}</span>
              <span
                className="status-pill"
                data-testid="document-version-badge"
              >
                {t("documents.versionBadge", { version: doc.version })}
              </span>
            </div>
            <h1 className="portal-page-title">{doc.title}</h1>
            <p className="portal-page-subtitle">{t("documents.factsNotice")}</p>
          </div>

          <div className="portal-page-actions">
            {aiFeaturesEnabled &&
              (aiCredentials.length > 0 ? (
                <>
                  <select
                    aria-label={t("ai.providerLabel")}
                    className="portal-input"
                    value={aiProvider}
                    onChange={(e) =>
                      setAiProvider(e.target.value as AiProvider)
                    }
                    data-testid="document-ai-provider-select"
                  >
                    {aiCredentials.map((cred) => (
                      <option key={cred.provider} value={cred.provider}>
                        {cred.provider === "openai"
                          ? t("ai.providerOpenai")
                          : t("ai.providerAnthropic")}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    disabled={improving}
                    onClick={() => void handleAiImprove()}
                    data-testid="document-ai-improve-button"
                  >
                    <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
                    <span>
                      {improving ? t("ai.improvingButton") : t("ai.improveButton")}
                    </span>
                  </button>
                </>
              ) : (
                <Link
                  href="/perfil"
                  className="portal-btn portal-btn--secondary"
                  data-testid="document-ai-configure-link"
                >
                  <Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t("ai.configureKeyLink")}</span>
                </Link>
              ))}

            <button
              type="button"
              className="portal-btn portal-btn--secondary"
              onClick={() => window.print()}
              data-testid="document-print-button"
            >
              <Printer size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>{t("documents.printButton")}</span>
            </button>

            <button
              type="button"
              className="portal-btn portal-btn--primary"
              disabled={saving || title.trim().length === 0}
              onClick={() => void handleSave()}
              data-testid="document-save-button"
            >
              <Save size={15} strokeWidth={1.75} aria-hidden="true" />
              <span>
                {saving
                  ? t("documents.savingButton")
                  : t("documents.saveButton")}
              </span>
            </button>

            {!confirmDelete ? (
              <button
                type="button"
                className="portal-btn portal-btn--danger-outline"
                onClick={() => setConfirmDelete(true)}
                data-testid="document-delete-button"
              >
                <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
                <span>{t("documents.deleteButton")}</span>
              </button>
            ) : (
              <div className="doc-delete-confirm">
                <button
                  type="button"
                  className="portal-btn portal-btn--danger-outline"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  data-testid="document-confirm-delete-button"
                >
                  {deleting
                    ? t("documents.deletingButton")
                    : t("documents.confirmDeleteButton")}
                </button>
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                >
                  {t("documents.cancelButton")}
                </button>
              </div>
            )}
          </div>
        </div>

        {errorMessage ? (
          <div className="portal-alert doc-no-print" role="alert">
            <span>{errorMessage}</span>
          </div>
        ) : null}

        {saveMessage ? (
          <div
            className="portal-success-banner doc-no-print"
            role="status"
            data-testid="document-save-status"
          >
            <span>{saveMessage}</span>
          </div>
        ) : null}

        <div className="doc-workspace-grid">
          <section
            className="doc-editor-panel doc-no-print"
            aria-label={t("documents.contentLabel")}
          >
            <div className="profile-field">
              <label htmlFor="doc-title-input" className="profile-label">
                {t("documents.titleLabel")}
              </label>
              <input
                id="doc-title-input"
                type="text"
                className="portal-input"
                maxLength={DOCUMENT_LIMITS.titleMax}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="profile-field">
              <label htmlFor="doc-content-textarea" className="profile-label">
                {t("documents.contentLabel")}
              </label>
              <textarea
                id="doc-content-textarea"
                className="portal-textarea doc-content-textarea"
                maxLength={DOCUMENT_LIMITS.contentMax}
                rows={22}
                value={content}
                onChange={(e) => setContent(e.target.value)}
              />
            </div>
          </section>

          <section
            className="doc-preview-sheet"
            aria-label={t("documents.previewTitle")}
            data-testid="document-printable-preview"
          >
            <div className="doc-preview-header doc-no-print">
              <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t("documents.previewTitle")}</span>
            </div>
            <MarkdownPreview content={content} />
          </section>
        </div>
      </div>
    </main>
  );
}
