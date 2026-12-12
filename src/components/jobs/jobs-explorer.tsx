"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { JobSummaryDto, SourceFreshnessDto } from "@/services/jobs/dto";
import type { StackFacet } from "@/services/jobs/stack-tags";
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "@/i18n/types";
import { jobsApiClient } from "@/lib/client/jobs-api";
import { formatFreshnessStateLabel } from "@/lib/client/jobs-format";
import { JobDetailDialog } from "@/components/jobs/job-detail-dialog";
import {
  buildAppendSearchParams,
  createSearchGenerationParams,
  EMPTY_FILTERS_STATE,
  JobsFiltersPanel,
  type JobsFilterUiState,
  type SearchGenerationBaseParams,
} from "@/components/jobs/jobs-filters-panel";
import {
  applyChipRemoval,
  buildActiveChips,
  JobsActiveChipsBar,
  type ActiveChipDescriptor,
} from "@/components/jobs/jobs-active-chips";
import { JobsMobileFiltersDrawer } from "@/components/jobs/jobs-mobile-filters-drawer";
import {
  JobsSearchToolbar,
  type JobsSortOption,
} from "@/components/jobs/jobs-search-toolbar";
import { JobsList } from "@/components/jobs/jobs-list";
import { JobsPagination } from "@/components/jobs/jobs-pagination";
import { useJobActions } from "@/components/jobs/use-job-actions";

function formatSearchTimeLabel(
  asOfIso: string | null,
  locale: Locale
): string | null {
  if (!asOfIso) return null;
  const parsed = new Date(asOfIso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(parsed);
}

export function resolveNextStackFacets(
  prevFacets: StackFacet[],
  mode: "replace" | "append",
  incomingFacets: StackFacet[] | undefined
): StackFacet[] {
  if (mode === "append") {
    return prevFacets;
  }
  return incomingFacets ?? [];
}

export function JobsExplorer() {
  const t = useT();
  const locale = useLocale();
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [sort, setSort] = useState<JobsSortOption>("newest");
  const [filters, setFilters] =
    useState<JobsFilterUiState>(EMPTY_FILTERS_STATE);

  const [items, setItems] = useState<JobSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [sourceFreshness, setSourceFreshness] = useState<SourceFreshnessDto[]>(
    []
  );
  const [stackFacets, setStackFacets] = useState<StackFacet[]>([]);

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState<{
    status: number;
    message: string;
  } | null>(null);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [isMasterDetailViewport, setIsMasterDetailViewport] = useState(false);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [completedSearchCount, setCompletedSearchCount] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const mountedRef = useRef(true);
  const activeGenerationRef = useRef<SearchGenerationBaseParams | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, 4500);
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1180px)");
    const syncViewport = () => setIsMasterDetailViewport(media.matches);
    syncViewport();
    media.addEventListener("change", syncViewport);
    return () => media.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Atalho "/" no desktop foca a busca quando foco não está em campo editável
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const applySearchResult = useCallback(
    (
      seq: number,
      mode: "replace" | "append",
      result: Awaited<ReturnType<typeof jobsApiClient.searchJobs>>
    ) => {
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        return;
      }

      hasLoadedOnceRef.current = true;
      setInitialLoading(false);
      setRefreshing(false);
      setLoadingMore(false);

      if (!result.ok) {
        if (mode === "replace") {
          setItems([]);
          setNextCursor(null);
          setHasMore(false);
        }
        setErrorState({ status: result.status, message: result.message });
        return;
      }

      setErrorState(null);
      setAsOf(result.data.asOf);
      setSourceFreshness(result.data.sourceFreshness);
      setStackFacets((prev) =>
        resolveNextStackFacets(prev, mode, result.data.stackFacets)
      );
      setNextCursor(result.data.nextCursor);
      setHasMore(result.data.hasMore);
      setItems((prev) =>
        mode === "append" ? [...prev, ...result.data.items] : result.data.items
      );
      setCompletedSearchCount((c) => c + 1);
    },
    []
  );

  const startReplaceSearch = useCallback(
    (
      nextQuery: string,
      nextSort: JobsSortOption,
      nextFilters: JobsFilterUiState
    ) => {
      const seq = ++requestSeqRef.current;
      if (!hasLoadedOnceRef.current) {
        setInitialLoading(true);
      } else {
        setRefreshing(true);
      }
      setLoadingMore(false);
      setNextCursor(null);
      setHasMore(false);
      setErrorState(null);

      const generationParams = createSearchGenerationParams(
        nextQuery,
        nextSort,
        nextFilters,
        20
      );
      activeGenerationRef.current = generationParams;
      void jobsApiClient.searchJobs(generationParams).then((result) => {
        applySearchResult(seq, "replace", result);
      });
    },
    [applySearchResult]
  );

  const updateFilters = useCallback(
    (nextFilters: JobsFilterUiState) => {
      setFilters(nextFilters);
      startReplaceSearch(appliedQuery, sort, nextFilters);
    },
    [appliedQuery, sort, startReplaceSearch]
  );

  const clearQuerySearch = useCallback(() => {
    setQueryInput("");
    setAppliedQuery("");
    startReplaceSearch("", sort, filters);
  }, [sort, filters, startReplaceSearch]);

  const loadJobs = useCallback(
    (mode: "replace" | "append", cursorOverride?: string | null) => {
      if (mode === "append") {
        const generationParams = activeGenerationRef.current;
        if (!generationParams || !cursorOverride) {
          setLoadingMore(false);
          return;
        }
        const seq = ++requestSeqRef.current;
        setLoadingMore(true);
        setErrorState(null);
        const params = buildAppendSearchParams(
          generationParams,
          cursorOverride
        );
        void jobsApiClient.searchJobs(params).then((result) => {
          applySearchResult(seq, "append", result);
        });
        return;
      }

      startReplaceSearch(appliedQuery, sort, filters);
    },
    [appliedQuery, sort, filters, applySearchResult, startReplaceSearch]
  );

  useEffect(() => {
    mountedRef.current = true;
    const seq = ++requestSeqRef.current;
    const generationParams = createSearchGenerationParams(
      "",
      "newest",
      EMPTY_FILTERS_STATE,
      20
    );
    activeGenerationRef.current = generationParams;
    void jobsApiClient.searchJobs(generationParams).then((result) => {
      applySearchResult(seq, "replace", result);
    });
    return () => {
      mountedRef.current = false;
    };
  }, [applySearchResult]);

  const availableSourceKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const src of sourceFreshness) {
      keys.add(src.key);
    }
    return Array.from(keys).sort();
  }, [sourceFreshness]);

  const activeChips = useMemo(
    () => buildActiveChips(appliedQuery, filters, t, locale),
    [appliedQuery, filters, t, locale]
  );

  function removeChip(chip: ActiveChipDescriptor) {
    const nextFilters = applyChipRemoval(chip, filters);
    if (nextFilters === null) {
      clearQuerySearch();
      return;
    }
    updateFilters(nextFilters);
  }

  function clearAllFilters() {
    setQueryInput("");
    setAppliedQuery("");
    setFilters(EMPTY_FILTERS_STATE);
    startReplaceSearch("", sort, EMPTY_FILTERS_STATE);
  }

  const {
    savingMap,
    applyingMap,
    detailJobId,
    detailLoading,
    detailError,
    detailJob,
    handleToggleSave,
    handleApplyClick,
    handleMarkApplied,
    handleOpenDetail,
    closeDetail,
  } = useJobActions({
    setItems,
    setErrorState,
    showToast,
  });

  const isSearching = initialLoading || refreshing;
  const allSourcesNeverSynced = useMemo(
    () =>
      sourceFreshness.length > 0 &&
      sourceFreshness.every((s) => s.lastSuccessAt === null),
    [sourceFreshness]
  );
  const lastUpdatedTime = useMemo(
    () => formatSearchTimeLabel(asOf, locale),
    [asOf, locale]
  );

  const freshnessSummaryText = useMemo(() => {
    if (sourceFreshness.length === 0) {
      return t("jobs.freshness.catalog");
    }
    if (allSourcesNeverSynced) {
      return t("jobs.freshness.neverSynced", {
        count: sourceFreshness.length,
      });
    }
    const freshCount = sourceFreshness.filter((s) => s.state === "fresh").length;
    const staleCount = sourceFreshness.filter((s) => s.state === "stale").length;
    const statesSample = Array.from(
      new Set(
        sourceFreshness.map((s) => formatFreshnessStateLabel(s.state, locale))
      )
    )
      .slice(0, 2)
      .join(", ");
    return t("jobs.freshness.summary", {
      total: sourceFreshness.length,
      fresh: freshCount,
      stale: staleCount,
      states: statesSample,
    });
  }, [sourceFreshness, allSourcesNeverSynced, locale, t]);

  const referenceNowMs = useMemo(
    () => (asOf ? Date.parse(asOf) : undefined),
    [asOf]
  );

  const showMasterDetailPanel = isMasterDetailViewport && detailJobId !== null;

  return (
    <main className="portal-page-main portal-page-main--vagas">
      <div className="container">
        <div className="vagas-top-heading">
          <h1
            id="conteudo-principal"
            tabIndex={-1}
            className="portal-page-title portal-page-title--compact"
          >
            {t("jobs.title")}
          </h1>
        </div>

        <div
          className={
            showMasterDetailPanel
              ? "vagas-layout vagas-layout--with-detail"
              : "vagas-layout"
          }
        >
          <aside className="vagas-sidebar" aria-label={t("jobs.sidebarAria")}>
            <JobsFiltersPanel
              idPrefix="desktop"
              filters={filters}
              stackFacets={stackFacets}
              availableSourceKeys={availableSourceKeys}
              onChange={updateFilters}
              onClearAll={clearAllFilters}
              isSearching={isSearching}
              resultsCount={items.length}
              hasMore={hasMore}
              completedSearchCount={completedSearchCount}
              lastUpdatedTime={lastUpdatedTime}
              errorMessage={errorState?.message ?? null}
              announceStatus={false}
            />
          </aside>

          <section
            className="vagas-results-col"
            aria-label={t("jobs.resultsAria")}
            aria-busy={isSearching}
          >
            <JobsSearchToolbar
              searchInputRef={searchInputRef}
              queryInput={queryInput}
              onQueryInputChange={setQueryInput}
              onSubmitSearch={(e) => {
                e.preventDefault();
                setAppliedQuery(queryInput);
                startReplaceSearch(queryInput, sort, filters);
              }}
              onClearQuery={clearQuerySearch}
              isSearching={isSearching}
              mobileFiltersOpen={mobileFiltersOpen}
              activeChipsCount={activeChips.length}
              onOpenMobileFilters={() => setMobileFiltersOpen(true)}
              refreshing={refreshing}
              initialLoading={initialLoading}
              errorState={errorState}
              itemsCount={items.length}
              hasMore={hasMore}
              completedSearchCount={completedSearchCount}
              lastUpdatedTime={lastUpdatedTime}
              freshnessSummaryText={freshnessSummaryText}
              sort={sort}
              onSortChange={(nextSort) => {
                setSort(nextSort);
                startReplaceSearch(appliedQuery, nextSort, filters);
              }}
            />

            <JobsActiveChipsBar
              chips={activeChips}
              onRemoveChip={removeChip}
              onClearAll={clearAllFilters}
            />

            <JobsList
              items={items}
              selectedJobId={detailJobId}
              initialLoading={initialLoading}
              refreshing={refreshing}
              errorState={errorState}
              allSourcesNeverSynced={allSourcesNeverSynced}
              activeChipsCount={activeChips.length}
              referenceNowMs={referenceNowMs}
              savingMap={savingMap}
              onRetry={() => void loadJobs("replace")}
              onClearAllFilters={clearAllFilters}
              onOpenDetail={(id) => void handleOpenDetail(id)}
              onToggleSave={(id, nextSaved) =>
                void handleToggleSave(id, nextSaved)
              }
              onApplyClick={(id) => void handleApplyClick(id)}
              onMarkApplied={(id) => void handleMarkApplied(id)}
              onBlockedUrl={() => showToast(t("jobs.blockedUrlToast"))}
            />

            <JobsPagination
              hasMore={hasMore}
              nextCursor={nextCursor}
              loadingMore={loadingMore}
              itemsCount={items.length}
              onLoadMore={(cursor) => void loadJobs("append", cursor)}
            />
          </section>

          {showMasterDetailPanel ? (
            <JobDetailDialog
              open={detailJobId !== null}
              mode="panel"
              loading={detailLoading}
              error={detailError}
              job={detailJob}
              saving={detailJob ? Boolean(savingMap[detailJob.id]) : false}
              applying={detailJob ? Boolean(applyingMap[detailJob.id]) : false}
              onClose={closeDetail}
              onToggleSave={(id, nextSaved) =>
                void handleToggleSave(id, nextSaved)
              }
              onApplyClick={(id) => void handleApplyClick(id)}
            />
          ) : null}
        </div>
      </div>

      <JobsMobileFiltersDrawer
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        filters={filters}
        stackFacets={stackFacets}
        availableSourceKeys={availableSourceKeys}
        onChange={updateFilters}
        onClearAll={clearAllFilters}
        isSearching={isSearching}
        resultsCount={items.length}
        hasMore={hasMore}
        completedSearchCount={completedSearchCount}
        lastUpdatedTime={lastUpdatedTime}
        errorMessage={errorState?.message ?? null}
      />

      {!isMasterDetailViewport ? (
        <JobDetailDialog
          open={detailJobId !== null}
          mode="dialog"
          loading={detailLoading}
          error={detailError}
          job={detailJob}
          saving={detailJob ? Boolean(savingMap[detailJob.id]) : false}
          applying={detailJob ? Boolean(applyingMap[detailJob.id]) : false}
          onClose={closeDetail}
          onToggleSave={(id, nextSaved) => void handleToggleSave(id, nextSaved)}
          onApplyClick={(id) => void handleApplyClick(id)}
        />
      ) : null}

      {toastMessage ? (
        <div
          className="portal-toast"
          role="status"
          aria-live="polite"
          data-testid="jobs-toast"
        >
          {toastMessage}
        </div>
      ) : null}
    </main>
  );
}
