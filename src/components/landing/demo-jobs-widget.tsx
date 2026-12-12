"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Bookmark, BookmarkCheck, Check, Search, X } from "lucide-react";
import type { DemoJobItemDto } from "@/services/jobs/dto";
import { jobsApiClient } from "@/lib/client/jobs-api";
import { JobCard } from "@/components/jobs/job-card";
import { useT } from "@/i18n/client";

const DEMO_REFERENCE_MS = Date.parse("2026-12-01T18:00:00.000Z");
const DEMO_SAVED_STORAGE_KEY = "radardev_demo_saved_ids";
const DEMO_SAVED_EVENT = "radardev-demo-saved-change";
const EMPTY_STRING_LIST: string[] = [];
let cachedSavedRaw: string | null = null;
let cachedSavedParsed: string[] = EMPTY_STRING_LIST;

function readDemoSavedSnapshot(): string[] {
  try {
    const raw = sessionStorage.getItem(DEMO_SAVED_STORAGE_KEY);
    if (raw === cachedSavedRaw) {
      return cachedSavedParsed;
    }
    cachedSavedRaw = raw;
    if (!raw) {
      cachedSavedParsed = EMPTY_STRING_LIST;
      return EMPTY_STRING_LIST;
    }
    const parsed = JSON.parse(raw);
    cachedSavedParsed = Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : EMPTY_STRING_LIST;
    return cachedSavedParsed;
  } catch {
    return EMPTY_STRING_LIST;
  }
}

function getServerDemoSavedSnapshot(): string[] {
  return EMPTY_STRING_LIST;
}

function subscribeDemoSaved(callback: () => void): () => void {
  window.addEventListener(DEMO_SAVED_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(DEMO_SAVED_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

type DemoChipKey = "pj" | "clt" | "remote" | "junior" | "usd";

const DEMO_CHIP_KEYS: readonly DemoChipKey[] = [
  "pj",
  "clt",
  "remote",
  "junior",
  "usd",
];

const DEMO_INITIAL_VISIBLE = 3;

function normalizeDemoLocation(
  workMode: DemoJobItemDto["workMode"],
  location: string | null
): string | null {
  if (!location) {
    return null;
  }
  const trimmed = location.trim();
  if (!trimmed) {
    return null;
  }
  if (workMode === "remote") {
    const stripped = trimmed.replace(/^(remoto|remote)\s*[·-]\s*/i, "").trim();
    if (!stripped || /^(remoto|remote)$/i.test(stripped)) {
      return null;
    }
    return stripped;
  }
  return trimmed;
}

export function TryDemoButton({ label }: { label: string }) {
  function handleClick() {
    const input = document.getElementById(
      "demo-search-input"
    ) as HTMLInputElement | null;
    if (!input) {
      return;
    }
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    input.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });
    input.focus({ preventScroll: true });
  }

  return (
    <button
      type="button"
      className="portal-btn portal-btn--secondary"
      onClick={handleClick}
      data-testid="cta-try-demo"
    >
      {label}
    </button>
  );
}

interface DemoJobsWidgetProps {
  initialItems: readonly DemoJobItemDto[];
}

export function DemoJobsWidget({ initialItems }: DemoJobsWidgetProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [selectedChips, setSelectedChips] = useState<DemoChipKey[]>([]);
  const [fetchedResult, setFetchedResult] = useState<{
    key: string;
    items: readonly DemoJobItemDto[];
    error: string | null;
  } | null>(null);
  const savedIds = useSyncExternalStore(
    subscribeDemoSaved,
    readDemoSavedSnapshot,
    getServerDemoSavedSnapshot
  );
  const [appliedMap, setAppliedMap] = useState<Record<string, DemoJobItemDto>>({});
  const [lastSimulatedJob, setLastSimulatedJob] = useState<DemoJobItemDto | null>(
    null
  );
  const [showAll, setShowAll] = useState(false);

  const trimmed = query.trim();
  const singleWorkMode = selectedChips.includes("remote") ? "remote" : undefined;
  const activeFetchKey =
    trimmed || singleWorkMode
      ? `${trimmed}|${singleWorkMode ?? ""}`
      : "";

  useEffect(() => {
    if (!activeFetchKey) {
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await jobsApiClient.fetchDemoJobs({
        q: trimmed || undefined,
        workMode: singleWorkMode,
      });
      if (cancelled) return;

      if (result.ok) {
        setFetchedResult({
          key: activeFetchKey,
          items: result.data.items,
          error: null,
        });
      } else {
        setFetchedResult({
          key: activeFetchKey,
          items: initialItems,
          error: result.message,
        });
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeFetchKey, trimmed, singleWorkMode, initialItems]);

  const apiItems =
    activeFetchKey && fetchedResult?.key === activeFetchKey
      ? fetchedResult.items
      : initialItems;
  const apiError =
    activeFetchKey && fetchedResult?.key === activeFetchKey
      ? fetchedResult.error
      : null;

  const filteredItems = apiItems.filter((job) => {
    const contractChips = selectedChips.filter(
      (c): c is "pj" | "clt" => c === "pj" || c === "clt"
    );
    if (
      contractChips.length > 0 &&
      !contractChips.includes(job.contractType as "pj" | "clt")
    ) {
      return false;
    }
    if (selectedChips.includes("remote") && job.workMode !== "remote") {
      return false;
    }
    if (selectedChips.includes("junior") && job.seniority !== "junior") {
      return false;
    }
    if (
      selectedChips.includes("usd") &&
      job.salary?.currency !== "USD"
    ) {
      return false;
    }
    if (query.trim().length > 0 && apiError) {
      const hay = [
        job.title,
        job.company ?? "",
        job.location ?? "",
        job.stackTags.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query.trim().toLowerCase())) {
        return false;
      }
    }
    return true;
  });

  const hasMoreItems = filteredItems.length > DEMO_INITIAL_VISIBLE;
  const visibleItems = showAll
    ? filteredItems
    : filteredItems.slice(0, DEMO_INITIAL_VISIBLE);

  function toggleChip(key: DemoChipKey) {
    setSelectedChips((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }

  function toggleDemoSave(jobId: string) {
    const next = savedIds.includes(jobId)
      ? savedIds.filter((id) => id !== jobId)
      : [...savedIds, jobId];
    try {
      sessionStorage.setItem(DEMO_SAVED_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new Event(DEMO_SAVED_EVENT));
    } catch {
      // Ignora erro de Storage
    }
  }

  function simulateApply(job: DemoJobItemDto) {
    setAppliedMap((prev) => ({ ...prev, [job.id]: job }));
    setLastSimulatedJob(job);
  }

  return (
    <section
      id="demo-ao-vivo"
      className="demo-panel"
      aria-labelledby="demo-widget-title"
      data-testid="demo-jobs-widget"
    >
      <div className="demo-panel-header">
        <div className="demo-panel-header-text">
          <h2 id="demo-widget-title" className="demo-panel-title">
            {t("landing.demo.title")}
          </h2>
          <p className="demo-panel-subtitle">{t("landing.demo.subtitle")}</p>
        </div>
        <span className="demo-data-note">{t("landing.demo.badge")}</span>
      </div>

      <div className="demo-controls">
        <div className="search-input-wrap">
          <Search
            size={16}
            strokeWidth={1.75}
            className="search-leading-icon"
            aria-hidden="true"
          />
          <label htmlFor="demo-search-input" className="visually-hidden">
            {t("landing.demo.searchLabel")}
          </label>
          <input
            id="demo-search-input"
            type="search"
            className="portal-input search-input-with-icon"
            placeholder={t("landing.demo.searchPlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={100}
            enterKeyHint="search"
          />
          {query.length > 0 ? (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => setQuery("")}
              aria-label={t("landing.demo.clearSearchAriaLabel")}
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div
          className="demo-chips-row"
          role="group"
          aria-label={t("landing.demo.chipsGroupAriaLabel")}
        >
          {DEMO_CHIP_KEYS.map((chipKey) => {
            const active = selectedChips.includes(chipKey);
            return (
              <button
                key={chipKey}
                type="button"
                className="filter-chip"
                aria-pressed={active}
                onClick={() => toggleChip(chipKey)}
              >
                {t(`landing.demo.chips.${chipKey}`)}
              </button>
            );
          })}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="empty-state-panel">
          <p className="empty-state-title">{t("landing.demo.emptyTitle")}</p>
          <button
            type="button"
            className="portal-btn portal-btn--secondary"
            onClick={() => {
              setQuery("");
              setSelectedChips([]);
            }}
          >
            {t("landing.demo.clearFilters")}
          </button>
        </div>
      ) : (
        <div className="demo-list">
          {visibleItems.map((job) => {
            const isSaved = savedIds.includes(job.id);
            const isSimulatedApplied = Boolean(appliedMap[job.id]);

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
                  location: normalizeDemoLocation(job.workMode, job.location),
                  salary: job.salary,
                  publishedAt: job.publishedAt,
                  isActive: job.isActive,
                  sourceLabel: "",
                  externalHost: null,
                  attribution: [],
                }}
                referenceNowMs={DEMO_REFERENCE_MS}
                testId="demo-job-card"
                actionsSlot={
                  <>
                    <button
                      type="button"
                      className={
                        isSaved
                          ? "portal-btn portal-btn--saved"
                          : "portal-btn portal-btn--secondary"
                      }
                      aria-pressed={isSaved}
                      onClick={() => toggleDemoSave(job.id)}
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
                        {isSaved
                          ? t("landing.demo.saved")
                          : t("landing.demo.save")}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={
                        isSimulatedApplied
                          ? "portal-btn portal-btn--secondary"
                          : "portal-btn portal-btn--accent"
                      }
                      onClick={() => simulateApply(job)}
                    >
                      {isSimulatedApplied ? (
                        <Check
                          size={15}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>
                        {isSimulatedApplied
                          ? t("landing.demo.simulatedApplied")
                          : t("landing.demo.apply")}
                      </span>
                    </button>
                  </>
                }
                extraFooterSlot={
                  lastSimulatedJob?.id === job.id ? (
                    <div
                      className="demo-banner-inline"
                      role="status"
                      aria-live="polite"
                    >
                      <span>
                        {t("landing.demo.bannerPrefix")}{" "}
                        <strong>{job.title}</strong>{" "}
                        {t("landing.demo.bannerMiddle")}
                      </span>
                      <Link
                        href="/cadastro"
                        className="portal-btn portal-btn--primary"
                      >
                        {t("landing.demo.bannerCta")}
                      </Link>
                    </div>
                  ) : null
                }
              />
            );
          })}
          {hasMoreItems ? (
            <div className="demo-show-more-wrap">
              <button
                type="button"
                className="portal-btn portal-btn--secondary demo-show-more-btn"
                onClick={() => setShowAll((prev) => !prev)}
                aria-expanded={showAll}
                data-testid="demo-show-more"
              >
                {showAll
                  ? t("landing.demo.showLess")
                  : `${t("landing.demo.showMore")} (${filteredItems.length - DEMO_INITIAL_VISIBLE})`}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
