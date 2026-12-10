"use client";

import { useState, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type {
  ContractType,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import type { JobAttributionDto, JobSalaryDto } from "@/services/jobs/dto";
import { technologyTagLabel } from "@/services/jobs/stack-tags";
import { useLocale, useT } from "@/i18n/client";
import { resolveJobLanguage } from "@/lib/job-language";
import {
  formatContractLabel,
  formatFullDateTimePtBr,
  formatRelativeUtcDate,
  formatSalaryRange,
  formatSeniorityLabel,
  formatWorkModeLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";

export interface JobCardModel {
  id: string;
  title: string;
  descriptionText?: string | null;
  company: string | null;
  stackTags: string[];
  contractType: ContractType;
  workMode: WorkMode;
  seniority: SeniorityLevel;
  location: string | null;
  salary: JobSalaryDto | null;
  publishedAt: string | null;
  isActive: boolean;
  sourceKey?: string | null;
  sourceLabel: string;
  externalHost: string | null;
  attribution: JobAttributionDto[];
}

interface JobCardProps {
  job: JobCardModel;
  referenceNowMs?: number;
  onOpenDetail?: (jobId: string) => void;
  badgesSlot?: ReactNode;
  timelineSlot?: ReactNode;
  actionsSlot: ReactNode;
  extraFooterSlot?: ReactNode;
  testId?: string;
}

export function JobCard({
  job,
  referenceNowMs,
  onOpenDetail,
  badgesSlot,
  timelineSlot,
  actionsSlot,
  extraFooterSlot,
  testId,
}: JobCardProps) {
  const t = useT();
  const locale = useLocale();
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const visibleTags = tagsExpanded
    ? job.stackTags
    : job.stackTags.slice(0, 5);
  const hiddenCount = Math.max(0, job.stackTags.length - 5);

  const metaParts = [
    job.company?.trim() || t("jobs.card.confidentialCompany"),
    job.location
      ? `${formatWorkModeLabel(job.workMode, locale)} (${job.location})`
      : formatWorkModeLabel(job.workMode, locale),
    formatSeniorityLabel(job.seniority, locale),
    formatContractLabel(job.contractType, locale),
  ];

  const publishedRelative = formatRelativeUtcDate(
    job.publishedAt,
    referenceNowMs,
    locale
  );
  const publishedFullTitle = formatFullDateTimePtBr(job.publishedAt, locale);
  const salaryLabel = formatSalaryRange(job.salary, locale);
  const hasSalary =
    job.salary !== null &&
    (job.salary.min !== null || job.salary.max !== null);

  const detectedLang = resolveJobLanguage({
    title: job.title,
    descriptionText: job.descriptionText,
    sourceKey: job.sourceKey,
  });
  const languageBadgeLabel =
    locale === "pt-BR" && detectedLang === "en"
      ? t("jobs.card.languageBadge.en")
      : locale === "en" && detectedLang === "pt"
        ? t("jobs.card.languageBadge.pt")
        : null;

  return (
    <article className="job-card" data-testid={testId ?? "job-card"}>
      <div className="job-card-top">
        {onOpenDetail ? (
          <button
            type="button"
            className="job-card-title-btn"
            onClick={() => onOpenDetail(job.id)}
          >
            {job.title}
          </button>
        ) : (
          <h3 className="job-card-title-btn">{job.title}</h3>
        )}

        <div className="job-card-top-badges">
          <span className="source-pill">{job.sourceLabel}</span>
          {!job.isActive ? (
            <span className="closed-badge">{t("jobs.card.closedBadge")}</span>
          ) : null}
          {languageBadgeLabel ? (
            <span className="source-pill" data-testid="job-language-badge">
              {languageBadgeLabel}
            </span>
          ) : null}
          {badgesSlot}
          <span
            className="job-card-date"
            title={publishedFullTitle || undefined}
          >
            {publishedRelative}
          </span>
        </div>
      </div>

      <p className="job-card-meta">{metaParts.join(" · ")}</p>

      <div className="job-card-salary-tags">
        <span
          className={
            hasSalary ? "job-salary" : "job-salary job-salary--muted"
          }
        >
          {salaryLabel}
        </span>

        {job.stackTags.length > 0 ? (
          <div
            className="job-tags-list"
            aria-label={t("jobs.card.stackAriaLabel")}
          >
            {visibleTags.map((tag, idx) => (
              <span
                key={`${job.id}-${tag}`}
                className={
                  !tagsExpanded && idx >= 3
                    ? "stack-tag stack-tag--mobile-collapsed"
                    : "stack-tag"
                }
              >
                {technologyTagLabel(tag)}
              </span>
            ))}
            {!tagsExpanded && hiddenCount > 0 ? (
              <button
                type="button"
                className="stack-tag-more-btn"
                onClick={() => setTagsExpanded(true)}
                aria-label={t("jobs.card.showMoreTagsAria", {
                  count: hiddenCount,
                })}
              >
                +{hiddenCount}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {timelineSlot}

      <div className="job-card-footer">
        <div className="job-destination">
          {job.externalHost ? (
            <span className="job-destination-host">
              <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
              <span>
                {t("jobs.card.destinationHost", { host: job.externalHost })}
              </span>
            </span>
          ) : (
            <span>{t("jobs.card.linkAfterSignup")}</span>
          )}

          {job.attribution.map((attr, index) => {
            const safeAttrUrl = sanitizeClientExternalHttpsUrl(attr.url);
            if (safeAttrUrl) {
              return (
                <a
                  key={`${job.id}-attr-${index}`}
                  href={safeAttrUrl}
                  target="_blank"
                  rel={sanitizeLinkRel()}
                  referrerPolicy="no-referrer"
                  className="job-attribution-link"
                >
                  {attr.label}
                </a>
              );
            }
            return (
              <span key={`${job.id}-attr-${index}`}>{attr.label}</span>
            );
          })}
        </div>

        <div className="job-card-actions">{actionsSlot}</div>
      </div>

      {extraFooterSlot}
    </article>
  );
}
