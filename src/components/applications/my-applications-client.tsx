"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { BookmarkMinus, ExternalLink, Search, X } from "lucide-react";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@/db/contracts";
import type { JobDetailDto, JobSummaryDto } from "@/services/jobs/dto";
import { jobsApiClient } from "@/lib/client/jobs-api";
import {
  formatFullDateTimePtBr,
  formatStatusLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { JobCard } from "@/components/jobs/job-card";
import { JobDetailDialog } from "@/components/jobs/job-detail-dialog";

const SKELETON_IDS = [1, 2, 3] as const;

export function shouldClearItemsOnLoadError(
  mode: "replace" | "append"
): boolean {
  return mode === "replace";
}

export function shouldShowApplicationsEmptyState(params: {
  initialLoading: boolean;
  refreshing: boolean;
  hasError: boolean;
  itemCount: number;
}): boolean {
  return (
    !params.initialLoading &&
    !params.refreshing &&
    !params.hasError &&
    params.itemCount === 0
  );
}

type TabKey =
  | "all"
  | "saved"
  | "opened"
  | "applied"
  | "interview"
  | "offer"
  | "rejected"
  | "archived";

const APPLICATION_TABS: ReadonlyArray<{
  key: TabKey;
  label: string;
  kind: "all" | "saved" | "opened";
  status: ApplicationStatus | "";
}> = [
  { key: "all", label: "Todas", kind: "all", status: "" },
  { key: "saved", label: "Salvas", kind: "saved", status: "" },
  { key: "opened", label: "Link aberto", kind: "opened", status: "opened" },
  { key: "applied", label: "Candidatadas", kind: "all", status: "applied" },
  { key: "interview", label: "Em entrevista", kind: "all", status: "interview" },
  { key: "offer", label: "Proposta", kind: "all", status: "offer" },
  { key: "rejected", label: "Recusadas", kind: "all", status: "rejected" },
  { key: "archived", label: "Arquivadas", kind: "all", status: "archived" },
];

interface MyApplicationsClientProps {
  userName: string;
  userEmail: string;
}

export function MyApplicationsClient({
  userName,
  userEmail,
}: MyApplicationsClientProps) {
  const [activeTab, setActiveTab] = useState<TabKey>("all");
  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");

  const [items, setItems] = useState<JobSummaryDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [asOf, setAsOf] = useState<string | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorState, setErrorState] = useState<{
    status: number;
    message: string;
  } | null>(null);

  const [pendingMap, setPendingMap] = useState<Record<string, boolean>>({});

  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailJob, setDetailJob] = useState<JobDetailDto | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef(0);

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

  const currentTabConfig = useMemo(
    () =>
      APPLICATION_TABS.find((t) => t.key === activeTab) ?? APPLICATION_TABS[0],
    [activeTab]
  );

  const applyActionsResult = useCallback(
    (
      seq: number,
      mode: "replace" | "append",
      result: Awaited<ReturnType<typeof jobsApiClient.listJobActions>>
    ) => {
      if (seq !== requestSeqRef.current) {
        return;
      }

      setInitialLoading(false);
      setRefreshing(false);
      setLoadingMore(false);

      if (!result.ok) {
        if (shouldClearItemsOnLoadError(mode)) {
          setItems([]);
          setNextCursor(null);
          setHasMore(false);
        }
        setErrorState({ status: result.status, message: result.message });
        return;
      }

      setErrorState(null);
      setAsOf(result.data.asOf);
      setNextCursor(result.data.nextCursor);
      setHasMore(result.data.hasMore);
      setItems((prev) =>
        mode === "append" ? [...prev, ...result.data.items] : result.data.items
      );
    },
    []
  );

  const loadActions = useCallback(
    (mode: "replace" | "append", cursorOverride?: string | null) => {
      const seq = ++requestSeqRef.current;
      if (mode === "append") {
        setLoadingMore(true);
      } else if (items.length === 0) {
        setInitialLoading(true);
      } else {
        setRefreshing(true);
      }
      setErrorState(null);

      void jobsApiClient
        .listJobActions({
          kind: currentTabConfig.kind,
          status: currentTabConfig.status,
          q: appliedQuery.trim() || undefined,
          limit: 20,
          cursor: mode === "append" ? cursorOverride : undefined,
        })
        .then((result) => {
          applyActionsResult(seq, mode, result);
        });
    },
    [currentTabConfig, appliedQuery, items.length, applyActionsResult]
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    void jobsApiClient
      .listJobActions({
        kind: currentTabConfig.kind,
        status: currentTabConfig.status,
        q: appliedQuery.trim() || undefined,
        limit: 20,
      })
      .then((result) => {
        if (cancelled) return;
        applyActionsResult(seq, "replace", result);
      });
    return () => {
      cancelled = true;
    };
  }, [currentTabConfig, appliedQuery, applyActionsResult]);

  async function handleStatusChange(
    jobId: string,
    nextStatus: ApplicationStatus
  ) {
    if (pendingMap[jobId]) return;
    setPendingMap((prev) => ({ ...prev, [jobId]: true }));

    const result = await jobsApiClient.updateJobStatus(jobId, nextStatus);
    setPendingMap((prev) => ({ ...prev, [jobId]: false }));

    if (!result.ok) {
      if (result.status === 401) {
        setErrorState({ status: 401, message: result.message });
      }
      showToast(result.message);
      return;
    }

    const updatedAction = result.data.action;
    setItems((prev) => {
      const mapped = prev.map((item) =>
        item.id === jobId ? { ...item, myAction: updatedAction } : item
      );
      return mapped.filter((item) => {
        if (item.id !== jobId) return true;
        if (
          currentTabConfig.status &&
          updatedAction.status !== currentTabConfig.status
        ) {
          return false;
        }
        if (
          currentTabConfig.kind === "all" &&
          !updatedAction.savedAt &&
          !updatedAction.applyClickedAt &&
          updatedAction.status === "none"
        ) {
          return false;
        }
        return true;
      });
    });

    setDetailJob((prev) =>
      prev && prev.id === jobId ? { ...prev, myAction: updatedAction } : prev
    );
    showToast(`Status atualizado para ${formatStatusLabel(nextStatus)}.`);
  }

  async function handleRemoveSaved(jobId: string) {
    if (pendingMap[jobId]) return;
    setPendingMap((prev) => ({ ...prev, [jobId]: true }));

    const result = await jobsApiClient.setJobSaved(jobId, false);
    setPendingMap((prev) => ({ ...prev, [jobId]: false }));

    if (!result.ok) {
      showToast(result.message);
      return;
    }

    const updatedAction = result.data.action;
    setItems((prev) =>
      prev
        .map((item) =>
          item.id === jobId ? { ...item, myAction: updatedAction } : item
        )
        .filter((item) => {
          if (item.id !== jobId) return true;
          if (currentTabConfig.kind === "saved") return false;
          if (
            !updatedAction.savedAt &&
            !updatedAction.applyClickedAt &&
            updatedAction.status === "none"
          ) {
            return false;
          }
          return true;
        })
    );

    setDetailJob((prev) =>
      prev && prev.id === jobId ? { ...prev, myAction: updatedAction } : prev
    );
    showToast("Removida das vagas salvas.");
  }

  async function handleOpenJobExternal(jobId: string) {
    if (pendingMap[jobId]) return;
    setPendingMap((prev) => ({ ...prev, [jobId]: true }));

    try {
      const result = await jobsApiClient.recordApplyClick(jobId);

      if (!result.ok) {
        showToast(result.message);
        return;
      }

      const safeUrl = sanitizeClientExternalHttpsUrl(result.data.externalUrl);
      if (!safeUrl) {
        showToast("URL externa inválida ou bloqueada por segurança.");
        return;
      }

      setItems((prev) =>
        prev.map((item) =>
          item.id === jobId ? { ...item, myAction: result.data.action } : item
        )
      );
      setDetailJob((prev) =>
        prev && prev.id === jobId ? { ...prev, myAction: result.data.action } : prev
      );
    } finally {
      setPendingMap((prev) => ({ ...prev, [jobId]: false }));
    }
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
              Minhas Candidaturas
            </h1>
            <p className="portal-page-subtitle">
              Histórico pessoal isolado para {userName} ({userEmail}).
            </p>
          </div>
          <Link href="/vagas" className="portal-btn portal-btn--secondary">
            Explorar vagas
          </Link>
        </div>

        <div className="vagas-results-col">
          <div
            className="candidaturas-tabs"
            role="tablist"
            aria-label="Filtrar candidaturas por estado"
          >
            {APPLICATION_TABS.map((tab) => {
              const selected = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  id={`candidaturas-tab-${tab.key}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="candidaturas-tabpanel"
                  className="candidaturas-tab-btn"
                  onClick={() => setActiveTab(tab.key)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <form
            className="search-form-row"
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedQuery(queryInput);
            }}
          >
            <div className="search-input-wrap">
              <Search
                size={16}
                strokeWidth={1.75}
                className="search-leading-icon"
                aria-hidden="true"
              />
              <label
                htmlFor="applications-search-input"
                className="visually-hidden"
              >
                Buscar no meu histórico
              </label>
              <input
                id="applications-search-input"
                type="search"
                className="portal-input search-input-with-icon"
                placeholder="Filtrar histórico por cargo, empresa ou stack..."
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
                    setQueryInput("");
                    setAppliedQuery("");
                  }}
                  aria-label="Limpar busca do histórico"
                >
                  <X size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <button type="submit" className="portal-btn portal-btn--primary">
              Filtrar
            </button>
          </form>

          <div
            id="candidaturas-tabpanel"
            role="tabpanel"
            aria-labelledby={`candidaturas-tab-${activeTab}`}
            aria-busy={initialLoading || refreshing}
            className="vagas-results-col"
          >
            {errorState ? (
            <div className="portal-alert" role="alert">
              <span>{errorState.message}</span>
              {errorState.status === 401 ? (
                <Link
                  href="/entrar?next=/candidaturas"
                  className="portal-btn portal-btn--primary"
                >
                  Entrar novamente
                </Link>
              ) : (
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  onClick={() => void loadActions("replace")}
                >
                  Tentar novamente
                </button>
              )}
            </div>
          ) : null}

          {initialLoading ? (
            <div
              className="jobs-cards-list"
              aria-label="Carregando suas candidaturas"
            >
              {SKELETON_IDS.map((cardId) => (
                <div key={cardId} className="t-skel" data-state="loading">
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
          ) : shouldShowApplicationsEmptyState({
              initialLoading,
              refreshing,
              hasError: Boolean(errorState),
              itemCount: items.length,
            }) ? (
            <div className="empty-state-panel">
              <h2 className="empty-state-title">
                {activeTab === "all" && !appliedQuery
                  ? "Seu histórico ainda está vazio"
                  : "Nenhuma vaga encontrada nesta aba"}
              </h2>
              <p className="empty-state-text">
                {activeTab === "all" && !appliedQuery
                  ? "Salve vagas interessantes ou clique em Candidatar-se para acompanhar datas e evolução do processo."
                  : "Altere a aba selecionada ou explore o catálogo para registrar novas candidaturas."}
              </p>
              <Link href="/vagas" className="portal-btn portal-btn--primary">
                Explorar vagas
              </Link>
            </div>
          ) : items.length > 0 ? (
            <div
              className={
                refreshing
                  ? "jobs-cards-list jobs-cards-list--refreshing"
                  : "jobs-cards-list"
              }
            >
              {items.map((job) => {
                const action = job.myAction;
                const currentStatus = action?.status ?? "none";
                const isSaved = Boolean(action?.savedAt);
                const isPending = Boolean(pendingMap[job.id]);
                const safeApplyUrl = sanitizeClientExternalHttpsUrl(
                  job.externalUrl
                );
                const selectId = `status-select-${job.id}`;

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
                    testId="application-card"
                    badgesSlot={
                      <span className="status-pill">
                        {formatStatusLabel(currentStatus)}
                      </span>
                    }
                    timelineSlot={
                      action ? (
                        <div className="application-timeline">
                          {action.savedAt ? (
                            <span>
                              Salva em {formatFullDateTimePtBr(action.savedAt)}
                            </span>
                          ) : null}
                          {action.applyClickedAt ? (
                            <span>
                              Link aberto em{" "}
                              {formatFullDateTimePtBr(action.applyClickedAt)}
                            </span>
                          ) : null}
                          <span>
                            Status atualizado em{" "}
                            {formatFullDateTimePtBr(action.statusUpdatedAt)}
                          </span>
                        </div>
                      ) : null
                    }
                    actionsSlot={
                      <>
                        <div className="status-select-wrap">
                          <label
                            htmlFor={selectId}
                            className="status-select-label"
                          >
                            Status:
                          </label>
                          <select
                            id={selectId}
                            className="portal-select status-select"
                            value={currentStatus}
                            disabled={isPending}
                            onChange={(e) =>
                              void handleStatusChange(
                                job.id,
                                e.target.value as ApplicationStatus
                              )
                            }
                          >
                            {APPLICATION_STATUSES.map((statusOpt) => (
                              <option key={statusOpt} value={statusOpt}>
                                {formatStatusLabel(statusOpt)}
                              </option>
                            ))}
                          </select>
                        </div>

                        {isSaved ? (
                          <button
                            type="button"
                            className="portal-btn portal-btn--danger-outline"
                            disabled={isPending}
                            onClick={() => void handleRemoveSaved(job.id)}
                          >
                            <BookmarkMinus
                              size={15}
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                            <span>Remover salva</span>
                          </button>
                        ) : null}

                        {job.isActive ? (
                          safeApplyUrl ? (
                            <a
                              href={safeApplyUrl}
                              target="_blank"
                              rel={sanitizeLinkRel()}
                              referrerPolicy="no-referrer"
                              className="portal-btn portal-btn--secondary"
                              onClick={() => void handleOpenJobExternal(job.id)}
                            >
                              <span>Abrir vaga</span>
                              <ExternalLink
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="portal-btn portal-btn--secondary"
                              onClick={() =>
                                showToast(
                                  "URL externa inválida ou bloqueada por segurança."
                                )
                              }
                            >
                              <span>Abrir vaga</span>
                              <ExternalLink
                                size={15}
                                strokeWidth={2}
                                aria-hidden="true"
                              />
                            </button>
                          )
                        ) : null}
                      </>
                    }
                  />
                );
              })}
            </div>
          ) : null}

            {hasMore && nextCursor ? (
              <div className="load-more-wrap">
                <button
                  type="button"
                  className="portal-btn portal-btn--secondary"
                  disabled={loadingMore}
                  onClick={() => void loadActions("append", nextCursor)}
                >
                  {loadingMore ? "Carregando mais..." : "Carregar mais"}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <JobDetailDialog
        open={detailJobId !== null}
        loading={detailLoading}
        error={detailError}
        job={detailJob}
        saving={detailJob ? Boolean(pendingMap[detailJob.id]) : false}
        applying={detailJob ? Boolean(pendingMap[detailJob.id]) : false}
        onClose={() => {
          setDetailJobId(null);
          setDetailJob(null);
          setDetailError(null);
        }}
        onToggleSave={(id, nextSaved) => {
          if (!nextSaved) {
            void handleRemoveSaved(id);
            return;
          }
          void (async () => {
            const res = await jobsApiClient.setJobSaved(id, true);
            if (!res.ok) {
              showToast(res.message);
              return;
            }
            setItems((prev) =>
              prev.map((item) =>
                item.id === id ? { ...item, myAction: res.data.action } : item
              )
            );
            setDetailJob((prev) =>
              prev && prev.id === id ? { ...prev, myAction: res.data.action } : prev
            );
            showToast("Vaga salva no seu perfil.");
          })();
        }}
        onApplyClick={(id) => void handleOpenJobExternal(id)}
      />

      {toastMessage ? (
        <div
          className="portal-toast"
          role="status"
          aria-live="polite"
          data-testid="candidaturas-toast"
        >
          {toastMessage}
        </div>
      ) : null}
    </main>
  );
}
