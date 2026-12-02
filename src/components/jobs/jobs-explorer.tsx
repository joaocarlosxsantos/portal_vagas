"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  ExternalLink,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type {
  JobDetailDto,
  JobSummaryDto,
  SourceFreshnessDto,
} from "@/services/jobs/dto";
import { jobsApiClient } from "@/lib/client/jobs-api";
import {
  formatContractLabel,
  formatFreshnessStateLabel,
  formatSeniorityLabel,
  formatStatusLabel,
  formatWorkModeLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { JobCard } from "@/components/jobs/job-card";
import { JobDetailDialog } from "@/components/jobs/job-detail-dialog";
import {
  buildAppendSearchParams,
  createSearchGenerationParams,
  EMPTY_FILTERS_STATE,
  JobsFiltersPanel,
  type JobsFilterUiState,
  type SearchGenerationBaseParams,
} from "@/components/jobs/jobs-filters-panel";
import { ModalDialog } from "@/components/ui/modal-dialog";

const SKELETON_IDS = [1, 2, 3, 4, 5] as const;

interface JobsExplorerProps {
  userName: string;
  userEmail: string;
}

export function JobsExplorer({ userName, userEmail }: JobsExplorerProps) {
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [sort, setSort] = useState<"newest" | "relevance" | "salary_desc">(
    "newest"
  );
  const [filters, setFilters] =
    useState<JobsFilterUiState>(EMPTY_FILTERS_STATE);

  const [items, setItems] = useState<JobSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [sourceFreshness, setSourceFreshness] = useState<SourceFreshnessDto[]>(
    []
  );

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState<{
    status: number;
    message: string;
  } | null>(null);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({});
  const [applyingMap, setApplyingMap] = useState<Record<string, boolean>>({});
  const [openedUrls, setOpenedUrls] = useState<Record<string, string>>({});
  const [popupBlockedMap, setPopupBlockedMap] = useState<
    Record<string, boolean>
  >({});

  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailJob, setDetailJob] = useState<JobDetailDto | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);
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
      if (seq !== requestSeqRef.current) {
        return;
      }

      setInitialLoading(false);
      setRefreshing(false);
      setLoadingMore(false);

      if (!result.ok) {
        setErrorState({ status: result.status, message: result.message });
        return;
      }

      setErrorState(null);
      setAsOf(result.data.asOf);
      setSourceFreshness(result.data.sourceFreshness);
      setNextCursor(result.data.nextCursor);
      setHasMore(result.data.hasMore);
      setItems((prev) =>
        mode === "append" ? [...prev, ...result.data.items] : result.data.items
      );
    },
    []
  );

  const updateFilters = useCallback(
    (
      updater:
        | JobsFilterUiState
        | ((prev: JobsFilterUiState) => JobsFilterUiState)
    ) => {
      setNextCursor(null);
      setHasMore(false);
      setFilters(updater);
    },
    []
  );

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

      const seq = ++requestSeqRef.current;
      if (items.length === 0) {
        setInitialLoading(true);
      } else {
        setRefreshing(true);
      }
      setNextCursor(null);
      setHasMore(false);
      setErrorState(null);

      const generationParams = createSearchGenerationParams(
        appliedQuery,
        sort,
        filters,
        20
      );
      activeGenerationRef.current = generationParams;
      void jobsApiClient.searchJobs(generationParams).then((result) => {
        applySearchResult(seq, "replace", result);
      });
    },
    [appliedQuery, sort, filters, items.length, applySearchResult]
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    const generationParams = createSearchGenerationParams(
      appliedQuery,
      sort,
      filters,
      20
    );
    activeGenerationRef.current = generationParams;
    void jobsApiClient.searchJobs(generationParams).then((result) => {
      if (cancelled) return;
      applySearchResult(seq, "replace", result);
    });
    return () => {
      cancelled = true;
    };
  }, [appliedQuery, sort, filters, searchNonce, applySearchResult]);

  const availableSourceKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const src of sourceFreshness) {
      keys.add(src.key);
    }
    return Array.from(keys).sort();
  }, [sourceFreshness]);

  const activeChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; remove: () => void }> = [];

    if (appliedQuery.trim()) {
      chips.push({
        id: "q",
        label: `Busca: ${appliedQuery.trim()}`,
        remove: () => {
          setNextCursor(null);
          setHasMore(false);
          setQueryInput("");
          setAppliedQuery("");
        },
      });
    }
    for (const tag of filters.stack) {
      chips.push({
        id: `stack-${tag}`,
        label: `Stack: ${tag}`,
        remove: () =>
          updateFilters((f) => ({
            ...f,
            stack: f.stack.filter((x) => x !== tag),
          })),
      });
    }
    for (const wm of filters.workMode) {
      chips.push({
        id: `wm-${wm}`,
        label: formatWorkModeLabel(wm),
        remove: () =>
          updateFilters((f) => ({
            ...f,
            workMode: f.workMode.filter((x) => x !== wm),
          })),
      });
    }
    for (const sen of filters.seniority) {
      chips.push({
        id: `sen-${sen}`,
        label: formatSeniorityLabel(sen),
        remove: () =>
          updateFilters((f) => ({
            ...f,
            seniority: f.seniority.filter((x) => x !== sen),
          })),
      });
    }
    for (const c of filters.contract) {
      chips.push({
        id: `contract-${c}`,
        label: formatContractLabel(c),
        remove: () =>
          updateFilters((f) => ({
            ...f,
            contract: f.contract.filter((x) => x !== c),
          })),
      });
    }
    if (filters.country) {
      chips.push({
        id: "country",
        label: `País: ${filters.country}`,
        remove: () => updateFilters((f) => ({ ...f, country: "" })),
      });
    }
    if (filters.location.trim()) {
      chips.push({
        id: "location",
        label: `Local: ${filters.location.trim()}`,
        remove: () => updateFilters((f) => ({ ...f, location: "" })),
      });
    }
    if (filters.salaryMin || filters.salaryMax || filters.hasSalary) {
      chips.push({
        id: "salary",
        label: filters.hasSalary ? "Com salário" : "Faixa salarial",
        remove: () =>
          updateFilters((f) => ({
            ...f,
            salaryMin: "",
            salaryMax: "",
            hasSalary: false,
          })),
      });
    }
    for (const src of filters.source) {
      chips.push({
        id: `src-${src}`,
        label: `Portal: ${src}`,
        remove: () =>
          updateFilters((f) => ({
            ...f,
            source: f.source.filter((x) => x !== src),
          })),
      });
    }
    if (filters.postedRange) {
      chips.push({
        id: "posted",
        label: `Período: ${filters.postedRange}`,
        remove: () => updateFilters((f) => ({ ...f, postedRange: "" })),
      });
    }
    if (filters.hideApplied) {
      chips.push({
        id: "hideApplied",
        label: "Ocultar candidatadas/arquivadas",
        remove: () => updateFilters((f) => ({ ...f, hideApplied: false })),
      });
    }
    return chips;
  }, [appliedQuery, filters, updateFilters]);

  function clearAllFilters() {
    setNextCursor(null);
    setHasMore(false);
    setQueryInput("");
    setAppliedQuery("");
    setFilters(EMPTY_FILTERS_STATE);
  }

  function updateItemMyAction(
    jobId: string,
    action: {
      savedAt: string | null;
      applyClickedAt: string | null;
      status: NonNullable<JobSummaryDto["myAction"]>["status"];
      statusUpdatedAt: string;
      archivedAt: string | null;
    }
  ) {
    setItems((prev) =>
      prev.map((item) =>
        item.id === jobId ? { ...item, myAction: action } : item
      )
    );
    setDetailJob((prev) =>
      prev && prev.id === jobId ? { ...prev, myAction: action } : prev
    );
  }

  async function handleToggleSave(jobId: string, nextSaved: boolean) {
    if (savingMap[jobId]) return;
    setSavingMap((prev) => ({ ...prev, [jobId]: true }));

    const result = await jobsApiClient.setJobSaved(jobId, nextSaved);
    setSavingMap((prev) => ({ ...prev, [jobId]: false }));

    if (!result.ok) {
      if (result.status === 401) {
        setErrorState({ status: 401, message: result.message });
      }
      showToast(result.message);
      return;
    }

    updateItemMyAction(jobId, result.data.action);
    showToast(
      nextSaved ? "Vaga salva no seu perfil." : "Vaga removida das salvas."
    );
  }

  async function handleApplyClick(jobId: string) {
    if (applyingMap[jobId]) return;
    setApplyingMap((prev) => ({ ...prev, [jobId]: true }));

    const result = await jobsApiClient.recordApplyClick(jobId);
    setApplyingMap((prev) => ({ ...prev, [jobId]: false }));

    if (!result.ok) {
      if (result.status === 401) {
        setErrorState({ status: 401, message: result.message });
      }
      showToast(result.message);
      return;
    }

    updateItemMyAction(jobId, result.data.action);

    const safeUrl = sanitizeClientExternalHttpsUrl(result.data.externalUrl);
    if (!safeUrl) {
      showToast("URL externa da vaga inválida ou bloqueada por segurança.");
      return;
    }

    setOpenedUrls((prev) => ({ ...prev, [jobId]: safeUrl }));
    const win = window.open(safeUrl, "_blank", "noopener,noreferrer");
    if (!win) {
      setPopupBlockedMap((prev) => ({ ...prev, [jobId]: true }));
      showToast(
        "Link registrado no seu histórico. O navegador bloqueou o popup — use 'Abrir vaga'."
      );
    } else {
      setPopupBlockedMap((prev) => ({ ...prev, [jobId]: false }));
      showToast(
        "Link oficial aberto e registrado no seu histórico. Ao concluir, marque como candidatada."
      );
    }
  }

  async function handleMarkApplied(jobId: string) {
    const result = await jobsApiClient.updateJobStatus(jobId, "applied");
    if (!result.ok) {
      showToast(result.message);
      return;
    }
    updateItemMyAction(jobId, result.data.action);
    showToast("Status atualizado para Candidatada.");
  }

  async function handleOpenDetail(jobId: string) {
    setDetailJobId(jobId);
    setDetailJob(null);
    setDetailError(null);
    setDetailLoading(true);

    const result = await jobsApiClient.getJobDetail(jobId);
    setDetailLoading(false);
    if (!result.ok) {
      setDetailError(result.message);
      return;
    }
    setDetailJob(result.data.job);
  }

  const freshnessSummaryText = useMemo(() => {
    if (sourceFreshness.length === 0) {
      return "Frescor de fontes carregado pelo catálogo";
    }
    const freshCount = sourceFreshness.filter((s) => s.state === "fresh").length;
    const staleCount = sourceFreshness.filter((s) => s.state === "stale").length;
    const statesSample = Array.from(
      new Set(sourceFreshness.map((s) => formatFreshnessStateLabel(s.state)))
    )
      .slice(0, 2)
      .join(", ");
    return `${sourceFreshness.length} fontes (${freshCount} atualizadas, ${staleCount} desatualizadas · ${statesSample}). Atualização automática entra no PR-07.`;
  }, [sourceFreshness]);

  const referenceNowMs = useMemo(
    () => (asOf ? Date.parse(asOf) : undefined),
    [asOf]
  );

  return (
    <main className="portal-page-main">
      <div className="container">
        <div className="portal-page-header">
          <div>
            <h1
              id="conteudo-principal"
              tabIndex={-1}
              className="portal-page-title"
            >
              Explorar vagas
            </h1>
            <p className="portal-page-subtitle">
              Sessão ativa para {userName} ({userEmail}).
            </p>
          </div>
          <Link
            href="/candidaturas"
            className="portal-btn portal-btn--secondary"
          >
            Minhas Candidaturas
          </Link>
        </div>

        <div className="vagas-layout">
          <aside className="vagas-sidebar" aria-label="Filtros de busca">
            <JobsFiltersPanel
              idPrefix="desktop"
              filters={filters}
              availableSourceKeys={availableSourceKeys}
              onChange={updateFilters}
              onClearAll={clearAllFilters}
            />
          </aside>

          <section
            className="vagas-results-col"
            aria-label="Pesquisa e resultados de vagas"
          >
            <form
              className="search-form-row"
              onSubmit={(e) => {
                e.preventDefault();
                setNextCursor(null);
                setHasMore(false);
                if (queryInput === appliedQuery) {
                  setSearchNonce((n) => n + 1);
                } else {
                  setAppliedQuery(queryInput);
                }
              }}
            >
              <div className="search-input-wrap">
                <Search
                  size={16}
                  strokeWidth={1.75}
                  className="search-leading-icon"
                  aria-hidden="true"
                />
                <label htmlFor="jobs-search-input" className="visually-hidden">
                  Buscar por cargo, tecnologia ou empresa
                </label>
                <input
                  ref={searchInputRef}
                  id="jobs-search-input"
                  type="search"
                  className="portal-input search-input-with-icon"
                  placeholder="Buscar por cargo, tecnologia ou empresa (ex: .NET C#, Backend Júnior)..."
                  value={queryInput}
                  onChange={(e) => setQueryInput(e.target.value)}
                  maxLength={200}
                  enterKeyHint="search"
                />
                {queryInput.length > 0 ? (
                  <button
                    type="button"
                    className="search-clear-btn"
                    onClick={() => {
                      setNextCursor(null);
                      setHasMore(false);
                      setQueryInput("");
                      setAppliedQuery("");
                    }}
                    aria-label="Limpar busca"
                  >
                    <X size={15} strokeWidth={2} aria-hidden="true" />
                  </button>
                ) : null}
              </div>

              <button type="submit" className="portal-btn portal-btn--primary">
                Buscar
              </button>
            </form>

            <div className="vagas-mobile-filter-bar">
              <button
                type="button"
                className="portal-btn portal-btn--secondary"
                onClick={() => setMobileFiltersOpen(true)}
              >
                <SlidersHorizontal
                  size={15}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>Filtros ({activeChips.length})</span>
              </button>
            </div>

            <div className="results-toolbar">
              <div className="results-meta">
                <span className="results-count" aria-live="polite">
                  {initialLoading
                    ? "Carregando catálogo..."
                    : `${items.length} ${items.length === 1 ? "vaga exibida" : "vagas exibidas"}${hasMore ? "+" : ""}`}
                </span>
                <span className="results-freshness">{freshnessSummaryText}</span>
              </div>

              <div className="sort-control">
                <label htmlFor="jobs-sort-select" className="sort-label">
                  Ordenar:
                </label>
                <select
                  id="jobs-sort-select"
                  className="portal-select"
                  value={sort}
                  onChange={(e) => {
                    setNextCursor(null);
                    setHasMore(false);
                    setSort(
                      e.target.value as "newest" | "relevance" | "salary_desc"
                    );
                  }}
                >
                  <option value="newest">Mais recentes</option>
                  <option value="relevance">Maior aderência</option>
                  <option value="salary_desc">Maior salário</option>
                </select>
              </div>
            </div>

            {activeChips.length > 0 ? (
              <div
                className="active-chips-bar"
                aria-label="Filtros ativos selecionados"
              >
                {activeChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    className="active-chip-btn"
                    onClick={chip.remove}
                    aria-label={`Remover filtro ${chip.label}`}
                  >
                    <span>{chip.label}</span>
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                  </button>
                ))}
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  onClick={clearAllFilters}
                >
                  Limpar filtros
                </button>
              </div>
            ) : null}

            {errorState ? (
              <div className="portal-alert" role="alert">
                <span>{errorState.message}</span>
                {errorState.status === 401 ? (
                  <Link
                    href="/entrar?next=/vagas"
                    className="portal-btn portal-btn--primary"
                  >
                    Entrar novamente
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={() => void loadJobs("replace")}
                  >
                    Tentar novamente
                  </button>
                )}
              </div>
            ) : null}

            {initialLoading ? (
              <div
                className="jobs-cards-list"
                aria-label="Lista de vagas em carregamento"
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
                    </div>
                  </div>
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="empty-state-panel">
                <h2 className="empty-state-title">
                  Nenhuma vaga encontrada para esses filtros
                </h2>
                <p className="empty-state-text">
                  Ajuste os critérios de tecnologia, modalidade ou período para
                  ver mais oportunidades.
                </p>
                {activeChips.length > 0 ? (
                  <button
                    type="button"
                    className="portal-btn portal-btn--primary"
                    onClick={clearAllFilters}
                  >
                    Limpar todos os filtros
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
                  const isApplying = Boolean(applyingMap[job.id]);
                  const safeOpenedUrl = openedUrls[job.id];
                  const wasPopupBlocked = Boolean(popupBlockedMap[job.id]);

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
                        sourceLabel: job.source.label,
                        externalHost: job.externalHost,
                        attribution: job.attribution,
                      }}
                      referenceNowMs={referenceNowMs}
                      onOpenDetail={(id) => void handleOpenDetail(id)}
                      badgesSlot={
                        status !== "none" ? (
                          <span className="status-pill">
                            {formatStatusLabel(status)}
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
                            onClick={() =>
                              void handleToggleSave(job.id, !isSaved)
                            }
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
                            <span>{isSaved ? "Salva" : "Salvar"}</span>
                          </button>

                          {job.isActive ? (
                            <button
                              type="button"
                              className="portal-btn portal-btn--accent"
                              disabled={isApplying}
                              onClick={() => void handleApplyClick(job.id)}
                            >
                              <span>
                                {isApplying
                                  ? "Abrindo..."
                                  : status === "opened"
                                    ? "Abrir novamente"
                                    : "Candidatar-se"}
                              </span>
                              <ExternalLink
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            </button>
                          ) : null}

                          {status === "opened" ? (
                            <button
                              type="button"
                              className="portal-btn portal-btn--primary"
                              onClick={() => void handleMarkApplied(job.id)}
                            >
                              <Check
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                              <span>Marcar como candidatada</span>
                            </button>
                          ) : null}

                          {safeOpenedUrl &&
                          (wasPopupBlocked || status === "opened") ? (
                            <a
                              href={safeOpenedUrl}
                              target="_blank"
                              rel={sanitizeLinkRel()}
                              className="portal-btn portal-btn--secondary"
                            >
                              <span>Abrir vaga</span>
                              <ExternalLink
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            </a>
                          ) : null}
                        </>
                      }
                    />
                  );
                })}
              </div>
            )}

            {hasMore && nextCursor ? (
              <div className="load-more-wrap">
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  disabled={loadingMore}
                  onClick={() => void loadJobs("append", nextCursor)}
                >
                  {loadingMore ? "Carregando mais..." : "Carregar mais"}
                </button>
              </div>
            ) : null}
          </section>
        </div>
      </div>

      <ModalDialog
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title="Filtros de vagas"
        variant="drawer"
        closeLabel="Fechar filtros"
        footer={
          <button
            type="button"
            className="portal-btn portal-btn--primary"
            onClick={() => setMobileFiltersOpen(false)}
          >
            Ver resultados
          </button>
        }
      >
        <JobsFiltersPanel
          idPrefix="mobile"
          filters={filters}
          availableSourceKeys={availableSourceKeys}
          onChange={updateFilters}
          onClearAll={clearAllFilters}
        />
      </ModalDialog>

      <JobDetailDialog
        open={detailJobId !== null}
        loading={detailLoading}
        error={detailError}
        job={detailJob}
        saving={detailJob ? Boolean(savingMap[detailJob.id]) : false}
        applying={detailJob ? Boolean(applyingMap[detailJob.id]) : false}
        openedExternalUrl={detailJob ? (openedUrls[detailJob.id] ?? null) : null}
        onClose={() => {
          setDetailJobId(null);
          setDetailJob(null);
          setDetailError(null);
        }}
        onToggleSave={(id, nextSaved) => void handleToggleSave(id, nextSaved)}
        onApplyClick={(id) => void handleApplyClick(id)}
      />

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
