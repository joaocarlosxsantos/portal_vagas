"use client";

import type { FormEvent, RefObject } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useT } from "@/i18n/client";

export type JobsSortOption = "newest" | "relevance" | "salary_desc";

interface JobsSearchToolbarProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  queryInput: string;
  onQueryInputChange: (value: string) => void;
  onSubmitSearch: (event: FormEvent<HTMLFormElement>) => void;
  onClearQuery: () => void;
  isSearching: boolean;
  mobileFiltersOpen: boolean;
  activeChipsCount: number;
  onOpenMobileFilters: () => void;
  refreshing: boolean;
  initialLoading: boolean;
  errorState: { status: number; message: string } | null;
  itemsCount: number;
  hasMore: boolean;
  completedSearchCount: number;
  lastUpdatedTime: string | null;
  freshnessSummaryText: string;
  sort: JobsSortOption;
  onSortChange: (nextSort: JobsSortOption) => void;
}

export function JobsSearchToolbar({
  searchInputRef,
  queryInput,
  onQueryInputChange,
  onSubmitSearch,
  onClearQuery,
  isSearching,
  mobileFiltersOpen,
  activeChipsCount,
  onOpenMobileFilters,
  refreshing,
  initialLoading,
  errorState,
  itemsCount,
  hasMore,
  completedSearchCount,
  lastUpdatedTime,
  freshnessSummaryText,
  sort,
  onSortChange,
}: JobsSearchToolbarProps) {
  const t = useT();
  const jobWord =
    itemsCount === 1
      ? t("jobs.toolbar.jobSingular")
      : t("jobs.toolbar.jobPlural");
  const jobDisplayedWord =
    itemsCount === 1
      ? t("jobs.toolbar.jobDisplayedSingular")
      : t("jobs.toolbar.jobDisplayedPlural");

  return (
    <>
      <div className="search-sort-row">
        <form className="search-form-row" onSubmit={onSubmitSearch}>
          <div className="search-input-wrap">
            <Search
              size={16}
              strokeWidth={1.75}
              className="search-leading-icon"
              aria-hidden="true"
            />
            <label htmlFor="jobs-search-input" className="visually-hidden">
              {t("jobs.toolbar.searchLabel")}
            </label>
            <input
              ref={searchInputRef}
              id="jobs-search-input"
              type="search"
              className="portal-input search-input-with-icon"
              placeholder={t("jobs.toolbar.searchPlaceholder")}
              value={queryInput}
              onChange={(e) => onQueryInputChange(e.target.value)}
              maxLength={200}
              enterKeyHint="search"
              aria-keyshortcuts="/"
            />
            {queryInput.length > 0 ? (
              <button
                type="button"
                className="search-clear-btn"
                onClick={onClearQuery}
                aria-label={t("jobs.toolbar.clearSearchAria")}
              >
                <X size={15} strokeWidth={2} aria-hidden="true" />
              </button>
            ) : (
              <kbd
                className="search-shortcut-kbd"
                title={t("jobs.toolbar.shortcutHint")}
                aria-hidden="true"
              >
                /
              </kbd>
            )}
          </div>

          <button
            type="submit"
            className="portal-btn portal-btn--primary"
            data-testid="jobs-search-submit"
          >
            {isSearching
              ? t("jobs.toolbar.searching")
              : t("jobs.toolbar.searchSubmit")}
          </button>
        </form>

        <div className="sort-control">
          <label htmlFor="jobs-sort-select" className="sort-label">
            {t("jobs.toolbar.sortLabel")}
          </label>
          <select
            id="jobs-sort-select"
            className="portal-select"
            value={sort}
            onChange={(e) => onSortChange(e.target.value as JobsSortOption)}
          >
            <option value="newest">{t("jobs.toolbar.sortNewest")}</option>
            <option value="relevance">{t("jobs.toolbar.sortRelevance")}</option>
            <option value="salary_desc">
              {t("jobs.toolbar.sortSalaryDesc")}
            </option>
          </select>
        </div>
      </div>

      <div className="vagas-mobile-filter-bar">
        <button
          type="button"
          className="portal-btn portal-btn--secondary"
          aria-haspopup="dialog"
          aria-expanded={mobileFiltersOpen}
          onClick={onOpenMobileFilters}
        >
          <SlidersHorizontal
            size={15}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <span>
            {t("jobs.toolbar.filtersButton", { count: activeChipsCount })}
          </span>
        </button>
        {refreshing ? (
          <span
            className="vagas-mobile-busy"
            data-testid="mobile-bar-searching"
          >
            {t("jobs.toolbar.searching")}
          </span>
        ) : null}
      </div>

      <div className="results-toolbar">
        <div className="results-meta">
          <span className="results-count">
            {initialLoading ? (
              t("jobs.toolbar.loadingCatalog")
            ) : refreshing ? (
              <span
                className="results-searching-inline"
                data-testid="results-searching"
              >
                <progress
                  aria-label={t("jobs.toolbar.searchingJobsAria")}
                  className="portal-progress-inline"
                />
                <span>{t("jobs.toolbar.searching")}</span>
              </span>
            ) : errorState ? (
              itemsCount > 0 ? (
                `${itemsCount} ${jobDisplayedWord} ${t("jobs.toolbar.refreshFailedSuffix")}`
              ) : (
                t("jobs.toolbar.catalogRefreshError")
              )
            ) : (
              `${itemsCount} ${jobDisplayedWord}${hasMore ? "+" : ""}`
            )}
          </span>
          <span
            className={
              !isSearching && !errorState && completedSearchCount > 0
                ? "results-status"
                : "results-status visually-hidden"
            }
            role={mobileFiltersOpen ? undefined : "status"}
            aria-live={mobileFiltersOpen ? undefined : "polite"}
            data-testid="results-status"
            data-search-seq={completedSearchCount}
          >
            {!isSearching && !errorState && completedSearchCount > 0
              ? `${t("jobs.toolbar.searchDonePrefix")}${lastUpdatedTime ? t("jobs.toolbar.searchDoneAt", { time: lastUpdatedTime }) : ""} · ${itemsCount} ${jobWord}${hasMore ? "+" : ""}`
              : ""}
          </span>
          <span className="results-freshness">{freshnessSummaryText}</span>
        </div>
      </div>
    </>
  );
}
