"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  ExternalLink,
  FileText,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import type { JobDetailDto } from "@/services/jobs/dto";
import type { DocumentKind } from "@/services/documents/schemas";
import type { JobProfileMatchResult } from "@/services/match/engine";
import { useLocale, useT } from "@/i18n/client";
import { documentsApiClient } from "@/lib/client/documents-api";
import { jobsApiClient } from "@/lib/client/jobs-api";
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
  const [matchState, setMatchState] = useState<{
    jobId: string;
    loading: boolean;
    result: JobProfileMatchResult | null;
  } | null>(null);
  const jobId = job?.id ?? null;

  useEffect(() => {
    if (!open || loading || !jobId) {
      return;
    }

    let cancelled = false;

    void jobsApiClient
      .getJobMatch(jobId)
      .then((res) => {
        if (cancelled) return;
        setMatchState({
          jobId,
          loading: false,
          result: res.ok ? res.data.match : null,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setMatchState({
            jobId,
            loading: false,
            result: null,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, loading, jobId]);

  const matchLoading =
    Boolean(open && !loading && jobId) && matchState?.jobId !== jobId;
  const matchResult =
    open && !loading && jobId && matchState?.jobId === jobId
      ? matchState.result
      : null;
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

          {matchLoading ? (
            <div
              className="job-match-card job-match-card--loading"
              data-testid="job-match-loading"
              aria-live="polite"
            >
              <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t("jobs.detail.match.loading")}</span>
            </div>
          ) : null}

          {!matchLoading && matchResult ? (
            matchResult.isProfileEmpty || matchResult.score === null ? (
              <section
                className="job-match-card job-match-card--empty"
                aria-label={t("jobs.detail.match.sectionTitle")}
                data-testid="job-match-empty"
              >
                <div className="job-match-header">
                  <span className="job-match-title">
                    <UserCheck size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t("jobs.detail.match.emptyProfileTitle")}</span>
                  </span>
                </div>
                <p className="job-match-hint">
                  {t("jobs.detail.match.emptyProfileHint")}
                </p>
                <Link
                  href="/perfil"
                  className="portal-btn portal-btn--secondary job-match-profile-link"
                  data-testid="job-match-profile-link"
                >
                  {t("jobs.detail.match.completeProfileLink")}
                </Link>
              </section>
            ) : (
              <section
                className="job-match-card"
                aria-label={t("jobs.detail.match.sectionTitle")}
                data-testid="job-match-card"
              >
                <div className="job-match-header">
                  <span className="job-match-title">
                    <Sparkles size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t("jobs.detail.match.sectionTitle")}</span>
                  </span>
                  <span
                    className={`job-match-badge ${
                      matchResult.score >= 70
                        ? "job-match-badge--high"
                        : matchResult.score >= 40
                          ? "job-match-badge--medium"
                          : "job-match-badge--low"
                    }`}
                    data-testid="job-match-score-badge"
                  >
                    {t("jobs.detail.match.scoreBadge", {
                      score: matchResult.score,
                    })}
                  </span>
                </div>

                {matchResult.factors.length > 0 ? (
                  <ul className="job-match-factors">
                    {matchResult.factors.map((factor) => {
                      const label =
                        factor.key === "skills"
                          ? t("jobs.detail.match.factorSkills")
                          : factor.key === "seniority"
                            ? t("jobs.detail.match.factorSeniority")
                            : t("jobs.detail.match.factorLanguage");
                      return (
                        <li key={factor.key} className="job-match-factor-item">
                          <span className="job-match-factor-name">
                            {label} ({factor.score}/{factor.maxScore}):
                          </span>{" "}
                          <span className="job-match-factor-desc">
                            {factor.explanation}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}

                {matchResult.matchedSkills.length > 0 ? (
                  <div className="job-match-group">
                    <span className="job-match-group-label">
                      <CheckCircle2
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <span>{t("jobs.detail.match.matchedSkillsLabel")}</span>
                    </span>
                    <div className="job-match-pills">
                      {matchResult.matchedSkills.map((skill) => (
                        <span
                          key={skill}
                          className="job-match-pill job-match-pill--matched"
                        >
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="job-match-group" data-testid="job-match-gaps">
                  <span className="job-match-group-label">
                    {t("jobs.detail.match.gapsLabel")}
                  </span>
                  {matchResult.gaps.length > 0 ? (
                    <div className="job-match-pills">
                      {matchResult.gaps.map((gap) => (
                        <span
                          key={`${gap.type}:${gap.label}`}
                          className="job-match-pill job-match-pill--gap"
                        >
                          {gap.label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="job-match-no-gaps">
                      {t("jobs.detail.match.noGaps")}
                    </p>
                  )}
                </div>
              </section>
            )
          ) : null}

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
