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
  company: string | null;
  stackTags: string[];
  contractType: ContractType;
  workMode: WorkMode;
  seniority: SeniorityLevel;
  location: string | null;
  salary: JobSalaryDto | null;
  publishedAt: string | null;
  isActive: boolean;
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
  const [tagsExpanded, setTagsExpanded] = useState(false);

  const visibleTags = tagsExpanded
    ? job.stackTags
    : job.stackTags.slice(0, 5);
  const hiddenCount = Math.max(0, job.stackTags.length - 5);

  const metaParts = [
    job.company?.trim() || "Empresa confidencial",
    job.location
      ? `${formatWorkModeLabel(job.workMode)} (${job.location})`
      : formatWorkModeLabel(job.workMode),
    formatSeniorityLabel(job.seniority),
    formatContractLabel(job.contractType),
  ];

  const publishedRelative = formatRelativeUtcDate(
    job.publishedAt,
    referenceNowMs
  );
  const publishedFullTitle = formatFullDateTimePtBr(job.publishedAt);
  const salaryLabel = formatSalaryRange(job.salary);
  const hasSalary =
    job.salary !== null &&
    (job.salary.min !== null || job.salary.max !== null);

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
            <span className="closed-badge">Vaga encerrada</span>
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
          <div className="job-tags-list" aria-label="Tecnologias da vaga">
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
                aria-label={`Mostrar mais ${hiddenCount} tags`}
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
              <span>Destino: {job.externalHost}</span>
            </span>
          ) : (
            <span>Link apenas após cadastro gratuito</span>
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
