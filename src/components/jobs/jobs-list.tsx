"use client";

import Link from "next/link";
import { Bookmark, BookmarkCheck, Check, ExternalLink } from "lucide-react";
import type { JobSummaryDto } from "@/services/jobs/dto";
import { useLocale, useT } from "@/i18n/client";
import {
  formatStatusLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { JobCard } from "@/components/jobs/job-card";

const SKELETON_IDS = [1, 2, 3, 4, 5] as const;

interface JobsListProps {
  items: JobSummaryDto[];
  selectedJobId?: string | null;
  initialLoading: boolean;
  refreshing: boolean;
  errorState: { status: number; message: string } | null;
  allSourcesNeverSynced: boolean;
  activeChipsCount: number;
  referenceNowMs: number | undefined;
  savingMap: Record<string, boolean>;
  onRetry: () => void;
  onClearAllFilters: () => void;
  onOpenDetail: (jobId: string) => void;
  onToggleSave: (jobId: string, nextSaved: boolean) => void;
  onApplyClick: (jobId: string) => void;
  onMarkApplied: (jobId: string) => void;
  onBlockedUrl: () => void;
}

export function JobsList({
  items,
  selectedJobId = null,
  initialLoading,
  refreshing,
  errorState,
  allSourcesNeverSynced,
  activeChipsCount,
  referenceNowMs,
  savingMap,
  onRetry,
  onClearAllFilters,
  onOpenDetail,
  onToggleSave,
  onApplyClick,
  onMarkApplied,
  onBlockedUrl,
}: JobsListProps) {
  const t = useT();
  const locale = useLocale();

  return (
    <>
      {errorState ? (
        <div className="portal-alert" role="alert">
          <span>{errorState.message}</span>
          {errorState.status === 401 ? (
            <Link
              href="/entrar?next=/vagas"
              className="portal-btn portal-btn--primary"
            >
              {t("jobs.list.loginAgain")}
            </Link>
          ) : (
            <button
              type="button"
              className="portal-btn portal-btn--secondary"
              onClick={onRetry}
            >
              {t("jobs.list.retry")}
            </button>
          )}
        </div>
      ) : null}

      {initialLoading ? (
        <div
          className="jobs-cards-list"
          aria-label={t("jobs.list.loadingAria")}
        >
          {SKELETON_IDS.map((cardId) => (
            <div
              key={cardId}
              className="t-skel"
              data-state="loading"
              data-testid="vaga-skeleton"
            >
              <div
                className="t-skel-skeleton is-pulsing"
                aria-hidden="true"
              >
                <div className="t-skel-bar t-skel-bar--title" />
                <div className="t-skel-bar t-skel-bar--meta" />
                <div className="t-skel-bar t-skel-bar--tags" />
                <div className="t-skel-bar t-skel-bar--footer" />
              </div>
            </div>
          ))}
        </div>
      ) : (errorState || refreshing) && items.length === 0 ? null : items.length === 0 ? (
        <div className="empty-state-panel" data-testid="empty-state-panel">
          {allSourcesNeverSynced ? (
            <>
              <h2 className="empty-state-title">
                {t("jobs.list.emptyNeverSyncedTitle")}
              </h2>
              <p className="empty-state-text">
                {t("jobs.list.emptyNeverSyncedText")}
              </p>
            </>
          ) : (
            <>
              <h2 className="empty-state-title">{t("jobs.list.emptyTitle")}</h2>
              <p className="empty-state-text">{t("jobs.list.emptyText")}</p>
            </>
          )}
          {activeChipsCount > 0 ? (
            <button
              type="button"
              className="portal-btn portal-btn--primary"
              onClick={onClearAllFilters}
            >
              {t("jobs.list.clearAllFilters")}
            </button>
          ) : null}
        </div>
      ) : (
        <div
          className={
            refreshing
              ? "jobs-cards-list jobs-cards-list--refreshing"
              : "jobs-cards-list"
          }
        >
          {items.map((job) => {
            const isSaved = Boolean(job.myAction?.savedAt);
            const status = job.myAction?.status ?? "none";
            const isSaving = Boolean(savingMap[job.id]);
            const safeApplyUrl = sanitizeClientExternalHttpsUrl(job.externalUrl);

            return (
              <JobCard
                key={job.id}
                job={{
                  id: job.id,
                  title: job.title,
                  company: job.company,
                  stackTags: job.stackTags,
                  contractType: job.contractType,
                  workMode: job.workMode,
                  seniority: job.seniority,
                  location: job.location,
                  salary: job.salary,
                  publishedAt: job.publishedAt,
                  isActive: job.isActive,
                  sourceKey: job.source.key,
                  sourceLabel: job.source.label,
                  externalHost: job.externalHost,
                  attribution: job.attribution,
                }}
                referenceNowMs={referenceNowMs}
                isSelected={selectedJobId === job.id}
                onOpenDetail={onOpenDetail}
                badgesSlot={
                  status !== "none" ? (
                    <span className="status-pill">
                      {formatStatusLabel(status, locale)}
                    </span>
                  ) : null
                }
                actionsSlot={
                  <>
                    <button
                      type="button"
                      className={
                        isSaved
                          ? "portal-btn portal-btn--saved"
                          : "portal-btn portal-btn--secondary"
                      }
                      disabled={isSaving}
                      aria-pressed={isSaved}
                      onClick={() => onToggleSave(job.id, !isSaved)}
                    >
                      {isSaved ? (
                        <BookmarkCheck
                          size={15}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      ) : (
                        <Bookmark
                          size={15}
                          strokeWidth={1.75}
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {isSaved ? t("jobs.detail.saved") : t("jobs.detail.save")}
                      </span>
                    </button>

                    {job.isActive ? (
                      safeApplyUrl ? (
                        <a
                          href={safeApplyUrl}
                          target="_blank"
                          rel={sanitizeLinkRel()}
                          referrerPolicy="no-referrer"
                          className="portal-btn portal-btn--accent"
                          onClick={() => onApplyClick(job.id)}
                        >
                          <span>
                            {status === "opened"
                              ? t("jobs.list.openAgain")
                              : t("jobs.list.apply")}
                          </span>
                          <ExternalLink
                            size={15}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </a>
                      ) : (
                        <button
                          type="button"
                          className="portal-btn portal-btn--accent"
                          onClick={onBlockedUrl}
                        >
                          <span>
                            {status === "opened"
                              ? t("jobs.list.openAgain")
                              : t("jobs.list.apply")}
                          </span>
                          <ExternalLink
                            size={15}
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </button>
                      )
                    ) : null}

                    {status === "opened" ? (
                      <button
                        type="button"
                        className="portal-btn portal-btn--primary"
                        onClick={() => onMarkApplied(job.id)}
                      >
                        <Check
                          size={15}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span>{t("jobs.list.markApplied")}</span>
                      </button>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </div>
      )}
    </>
  );
}
