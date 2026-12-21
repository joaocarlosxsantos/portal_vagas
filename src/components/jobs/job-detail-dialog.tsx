"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  FileText,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { JobDetailDto } from "@/services/jobs/dto";
import type { DocumentKind } from "@/services/documents/schemas";
import { useLocale, useT } from "@/i18n/client";
import { documentsApiClient } from "@/lib/client/documents-api";
import { resolveJobLanguage } from "@/lib/job-language";
import {
  formatContractLabel,
  formatSalaryRange,
  formatSeniorityLabel,
  formatWorkModeLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { ModalDialog } from "@/components/ui/modal-dialog";

interface JobDetailDialogProps {
  open: boolean;
  mode?: "dialog" | "panel";
  loading: boolean;
  error: string | null;
  job: JobDetailDto | null;
  saving: boolean;
  applying: boolean;
  onClose: () => void;
  onToggleSave: (jobId: string, nextSaved: boolean) => void;
  onApplyClick: (jobId: string) => void;
}

export function JobDetailDialog({
  open,
  mode = "dialog",
  loading,
  error,
  job,
  saving,
  applying,
  onClose,
  onToggleSave,
  onApplyClick,
}: JobDetailDialogProps) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [generatingKind, setGeneratingKind] = useState<DocumentKind | null>(
    null
  );
  const [docError, setDocError] = useState<string | null>(null);
  const safeExternalUrl = sanitizeClientExternalHttpsUrl(job?.externalUrl);
  const isSaved = Boolean(job?.myAction?.savedAt);
  const detectedLang = job
    ? resolveJobLanguage({
        title: job.title,
        descriptionText: job.descriptionText,
        sourceKey: job.source.key,
      })
    : "unknown";
  const languageBadgeLabel =
    locale === "pt-BR" && detectedLang === "en"
      ? t("jobs.card.languageBadge.en")
      : locale === "en" && detectedLang === "pt"
        ? t("jobs.card.languageBadge.pt")
        : null;

  const titleText = job ? job.title : t("jobs.detail.titleFallback");
  const modeLabel = job ? formatWorkModeLabel(job.workMode, locale) : "";
  const trimmedLocation = job?.location?.trim() || "";
  const isDuplicateLocation =
    job !== null &&
    trimmedLocation.length > 0 &&
    (trimmedLocation.toLocaleLowerCase(locale) ===
      modeLabel.toLocaleLowerCase(locale) ||
      trimmedLocation.toLocaleLowerCase(locale) ===
        job.workMode.toLocaleLowerCase());

  const footerContent = job ? (
    <>
      <button
        type="button"
        className={
          isSaved
            ? "portal-btn portal-btn--saved"
            : "portal-btn portal-btn--secondary"
        }
        disabled={saving}
        aria-pressed={isSaved}
        onClick={() => onToggleSave(job.id, !isSaved)}
      >
        {isSaved ? (
          <BookmarkCheck size={15} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Bookmark size={15} strokeWidth={1.75} aria-hidden="true" />
        )}
        <span>{isSaved ? t("jobs.detail.saved") : t("jobs.detail.save")}</span>
      </button>
      {job.isActive ? (
        safeExternalUrl ? (
          <a
            href={safeExternalUrl}
            target="_blank"
            rel={sanitizeLinkRel()}
            referrerPolicy="no-referrer"
            className="portal-btn portal-btn--accent"
            onClick={() => onApplyClick(job.id)}
          >
            <span>
              {applying ? t("jobs.detail.applying") : t("jobs.detail.apply")}
            </span>
            <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
          </a>
        ) : (
          <button
            type="button"
            className="portal-btn portal-btn--accent"
            disabled
          >
            <span>{t("jobs.detail.urlUnavailable")}</span>
            <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        )
      ) : (
        <span className="closed-badge">
          {t("jobs.detail.closedForApplications")}
        </span>
      )}
      <button
        type="button"
        className="portal-btn portal-btn--secondary"
        disabled={generatingKind !== null}
        data-testid="job-detail-generate-resume"
        onClick={() => {
          setGeneratingKind("resume");
          setDocError(null);
          void documentsApiClient
            .generateDocument({
              jobId: job.id,
              kind: "resume",
              locale,
            })
            .then((res) => {
              setGeneratingKind(null);
              if (!res.ok) {
                setDocError(res.message || t("jobs.detail.generateDocumentError"));
                return;
              }
              onClose();
              router.push(`/documentos/${res.data.document.id}`);
            });
        }}
      >
        <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
        <span>
          {generatingKind === "resume"
            ? t("jobs.detail.generatingDocument")
            : t("jobs.detail.generateResume")}
        </span>
      </button>
      <button
        type="button"
        className="portal-btn portal-btn--secondary"
        disabled={generatingKind !== null}
        data-testid="job-detail-generate-cover-letter"
        onClick={() => {
          setGeneratingKind("cover_letter");
          setDocError(null);
          void documentsApiClient
            .generateDocument({
              jobId: job.id,
              kind: "cover_letter",
              locale,
            })
            .then((res) => {
              setGeneratingKind(null);
              if (!res.ok) {
                setDocError(res.message || t("jobs.detail.generateDocumentError"));
                return;
              }
              onClose();
              router.push(`/documentos/${res.data.document.id}`);
            });
        }}
      >
        <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
        <span>
          {generatingKind === "cover_letter"
            ? t("jobs.detail.generatingDocument")
            : t("jobs.detail.generateCoverLetter")}
        </span>
      </button>
    </>
  ) : null;

  const bodyContent = (
    <>
      {loading ? (
        <div className="t-skel" data-state="loading" aria-live="polite">
          <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
            <div className="t-skel-bar t-skel-bar--title" />
            <div className="t-skel-bar t-skel-bar--meta" />
            <div className="t-skel-bar t-skel-bar--tags" />
          </div>
          <span className="visually-hidden">
            {t("jobs.detail.loadingDescription")}
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="portal-alert" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {docError ? (
        <div className="portal-alert" role="alert">
          <span>{docError}</span>
        </div>
      ) : null}

      {!loading && !error && job ? (
        <>
          <div className="job-detail-summary">
            <p className="job-card-meta">
              <span className="job-card-company">
                {job.company?.trim() || t("jobs.card.confidentialCompany")}
              </span>
              <span aria-hidden="true"> · </span>
              <span>
                {[
                  modeLabel,
                  ...(trimmedLocation && !isDuplicateLocation
                    ? [trimmedLocation]
                    : []),
                  formatSeniorityLabel(job.seniority, locale),
                  formatContractLabel(job.contractType, locale),
                  formatSalaryRange(job.salary, locale),
                ].join(" · ")}
              </span>
            </p>

            {languageBadgeLabel ? (
              <div className="job-card-top-badges">
                <span
                  className="source-pill"
                  data-testid="job-detail-language-badge"
                >
                  {languageBadgeLabel}
                </span>
              </div>
            ) : null}

            {job.externalHost ? (
              <div className="job-destination-host">
                <ShieldCheck size={15} strokeWidth={2} aria-hidden="true" />
                <span>
                  {t("jobs.detail.officialDomain", { host: job.externalHost })}
                </span>
              </div>
            ) : null}
          </div>

          <div className="notice-banner" role="note">
            <ShieldAlert
              size={18}
              strokeWidth={1.75}
              className="notice-icon"
              aria-hidden="true"
            />
            <span>
              {t("jobs.detail.thirdPartyNotice", { source: job.source.label })}
            </span>
          </div>

          <div
            className="job-description-plain"
            data-testid="job-detail-description"
          >
            {job.descriptionText?.trim() || t("jobs.detail.noDescription")}
          </div>
        </>
      ) : null}
    </>
  );

  if (mode === "panel") {
    if (!open) {
      return null;
    }

    return (
      <aside
        className="job-detail-panel"
        aria-label={t("jobs.detail.panelAria")}
        data-testid="job-detail-panel"
      >
        <div className="dialog-header">
          <h2 className="dialog-title">{titleText}</h2>
          <button
            type="button"
            className="dialog-close-btn"
            onClick={onClose}
            aria-label={t("jobs.detail.closeAria")}
          >
            <X size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
        <div className="dialog-body">{bodyContent}</div>
        {footerContent ? (
          <div className="dialog-footer">{footerContent}</div>
        ) : null}
      </aside>
    );
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={titleText}
      variant="drawer"
      closeLabel={t("jobs.detail.closeAria")}
      footer={footerContent}
    >
      {bodyContent}
    </ModalDialog>
  );
}
