"use client";

import type {
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import type { ClientJobsSearchParams } from "@/lib/client/jobs-api";
import { formatJobSourceLabel } from "@/lib/client/jobs-format";
import type { StackFacet } from "@/services/jobs/stack-tags";
import { useState } from "react";

export const SENIORITY_FILTER_OPTIONS: ReadonlyArray<{
  value: SeniorityLevel;
  label: string;
}> = [
  { value: "intern", label: "Estágio" },
  { value: "trainee", label: "Trainee" },
  { value: "junior", label: "Júnior" },
  { value: "mid", label: "Pleno" },
  { value: "senior", label: "Sênior" },
  { value: "lead", label: "Lead / Staff" },
  { value: "unknown", label: "Não especificado" },
];

export const CONTRACT_FILTER_OPTIONS: ReadonlyArray<{
  value: ContractType;
  label: string;
}> = [
  { value: "pj", label: "PJ" },
  { value: "clt", label: "CLT" },
  { value: "freelance", label: "Freelance" },
  { value: "other", label: "Outro" },
  { value: "unknown", label: "Não especificado" },
];

export const WORK_MODE_FILTER_OPTIONS: ReadonlyArray<{
  value: WorkMode;
  label: string;
}> = [
  { value: "remote", label: "Remoto" },
  { value: "hybrid", label: "Híbrido" },
  { value: "onsite", label: "Presencial" },
  { value: "unknown", label: "Não especificado" },
];

export type PostedRangeOption = "" | "24h" | "3d" | "7d" | "30d";

export interface JobsFilterUiState {
  stack: string[];
  seniority: SeniorityLevel[];
  contract: ContractType[];
  workMode: WorkMode[];
  country: string;
  location: string;
  salaryMin: string;
  salaryMax: string;
  currency: "" | "BRL" | "USD" | "EUR";
  salaryPeriod: "" | Exclude<SalaryPeriod, "unknown">;
  hasSalary: boolean;
  source: string[];
  postedRange: PostedRangeOption;
  hideApplied: boolean;
}

export const EMPTY_FILTERS_STATE: JobsFilterUiState = {
  stack: [],
  seniority: [],
  contract: [],
  workMode: [],
  country: "",
  location: "",
  salaryMin: "",
  salaryMax: "",
  currency: "",
  salaryPeriod: "",
  hasSalary: false,
  source: [],
  postedRange: "",
  hideApplied: false,
};

export function postedRangeToIso(
  range: PostedRangeOption,
  nowMs = Date.now()
): string | undefined {
  if (!range) return undefined;
  const hoursMap: Record<Exclude<PostedRangeOption, "">, number> = {
    "24h": 24,
    "3d": 72,
    "7d": 168,
    "30d": 720,
  };
  const hours = hoursMap[range];
  return new Date(nowMs - hours * 3600_000).toISOString();
}

export type SearchGenerationBaseParams = Omit<ClientJobsSearchParams, "cursor">;

export function buildSearchParamsFromUi(
  q: string,
  sort: "newest" | "relevance" | "salary_desc",
  filters: JobsFilterUiState,
  limit = 20,
  cursor?: string | null,
  nowMs = Date.now()
): ClientJobsSearchParams {
  const hasRangeBound =
    filters.salaryMin.trim().length > 0 || filters.salaryMax.trim().length > 0;
  const currency =
    filters.currency || (hasRangeBound || sort === "salary_desc" ? "BRL" : "");
  const salaryPeriod =
    filters.salaryPeriod ||
    (hasRangeBound || sort === "salary_desc" ? "month" : "");

  return {
    q: q.trim() || undefined,
    stack: filters.stack,
    seniority: filters.seniority,
    contract: filters.contract,
    workMode: filters.workMode,
    country: filters.country || undefined,
    location: filters.location.trim() || undefined,
    salaryMin: filters.salaryMin.trim() || undefined,
    salaryMax: filters.salaryMax.trim() || undefined,
    currency: currency || undefined,
    salaryPeriod: salaryPeriod || undefined,
    hasSalary: filters.hasSalary ? true : undefined,
    source: filters.source,
    postedAfter: postedRangeToIso(filters.postedRange, nowMs),
    hideApplied: filters.hideApplied || undefined,
    sort,
    limit,
    cursor,
  };
}

/**
 * Captura os parâmetros absolutos de uma nova geração de busca (página 1),
 * congelando `postedAfter` no instante `nowMs` para evitar mudança de `filterHash` na paginação.
 */
export function createSearchGenerationParams(
  q: string,
  sort: "newest" | "relevance" | "salary_desc",
  filters: JobsFilterUiState,
  limit = 20,
  nowMs = Date.now()
): SearchGenerationBaseParams {
  const { cursor: _ignored, ...baseParams } = buildSearchParamsFromUi(
    q,
    sort,
    filters,
    limit,
    undefined,
    nowMs
  );
  void _ignored;
  return baseParams;
}

/**
 * Constrói os parâmetros da página seguinte reaproveitando integralmente o snapshot
 * absoluto capturado na geração atual e variando apenas `cursor` (e `limit` opcional).
 */
export function buildAppendSearchParams(
  generationParams: SearchGenerationBaseParams,
  cursor: string,
  limitOverride?: number
): ClientJobsSearchParams {
  return {
    ...generationParams,
    limit: limitOverride ?? generationParams.limit,
    cursor,
  };
}

interface JobsFiltersPanelProps {
  idPrefix: string;
  filters: JobsFilterUiState;
  stackFacets: StackFacet[];
  availableSourceKeys: string[];
  onChange: (next: JobsFilterUiState) => void;
  onClearAll: () => void;
  isSearching?: boolean;
  resultsCount?: number;
  hasMore?: boolean;
  completedSearchCount?: number;
  lastUpdatedTime?: string | null;
  errorMessage?: string | null;
  announceStatus?: boolean;
}

export const INITIAL_STACK_FACETS_LIMIT = 12;

export function selectVisibleStackFacets(
  stackFacets: readonly StackFacet[],
  selectedStacks: readonly string[],
  searchQuery: string,
  showAll: boolean,
  limit = INITIAL_STACK_FACETS_LIMIT
): StackFacet[] {
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("pt-BR");
  if (normalizedQuery.length > 0) {
    return stackFacets.filter((facet) =>
      facet.label.toLocaleLowerCase("pt-BR").includes(normalizedQuery)
    );
  }

  if (showAll || stackFacets.length <= limit) {
    return [...stackFacets];
  }

  const selectedSet = new Set(selectedStacks);
  return stackFacets.filter(
    (facet, index) => index < limit || selectedSet.has(facet.value)
  );
}

function toggleArrayItem<T extends string>(list: T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

export function JobsFiltersPanel({
  idPrefix,
  filters,
  stackFacets,
  availableSourceKeys,
  onChange,
  onClearAll,
  isSearching = false,
  resultsCount = 0,
  hasMore = false,
  completedSearchCount = 0,
  lastUpdatedTime = null,
  errorMessage = null,
  announceStatus = false,
}: JobsFiltersPanelProps) {
  const [stackSearch, setStackSearch] = useState("");
  const [showAllStacks, setShowAllStacks] = useState(false);
  const showCompletedStatus =
    !isSearching && !errorMessage && completedSearchCount > 0;
  const hasStackSearch = stackSearch.trim().length > 0;
  const canToggleStackLimit =
    !hasStackSearch && stackFacets.length > INITIAL_STACK_FACETS_LIMIT;
  const visibleStackFacets = selectVisibleStackFacets(
    stackFacets,
    filters.stack,
    stackSearch,
    showAllStacks
  );

  return (
    <div className="filter-groups">
      <div className="filter-panel-feedback">
        <p className="filter-panel-hint">Os resultados atualizam ao mudar os filtros</p>
        {isSearching ? (
          <div
            className="filter-panel-busy"
            data-testid={`${idPrefix}-filter-searching`}
          >
            <progress
              aria-label="Buscando vagas"
              className="portal-progress-inline"
            />
            <span>Buscando...</span>
          </div>
        ) : null}
        {!isSearching && errorMessage ? (
          <p
            className="filter-panel-error"
            role={announceStatus ? "alert" : undefined}
            data-testid={`${idPrefix}-filter-error`}
          >
            {errorMessage}
          </p>
        ) : null}
        <p
          className={
            showCompletedStatus
              ? "filter-panel-status"
              : "filter-panel-status visually-hidden"
          }
          role={announceStatus ? "status" : undefined}
          aria-live={announceStatus ? "polite" : undefined}
          data-testid={`${idPrefix}-filter-status`}
          data-search-seq={completedSearchCount}
        >
          {showCompletedStatus
            ? `Busca concluída${lastUpdatedTime ? ` às ${lastUpdatedTime}` : ""} · ${resultsCount} ${resultsCount === 1 ? "vaga" : "vagas"}${hasMore ? "+" : ""}`
            : ""}
        </p>
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">Stack / Tecnologias</h3>
        {stackFacets.length > INITIAL_STACK_FACETS_LIMIT ? (
          <input
            className="portal-input stack-filter-search"
            type="search"
            aria-label="Buscar stack ou tecnologia"
            placeholder="Buscar tecnologia"
            value={stackSearch}
            onChange={(event) => setStackSearch(event.target.value)}
          />
        ) : null}
        <div className="filter-check-list">
          {visibleStackFacets.map((opt) => (
            <label key={opt.value} className="filter-check-label">
              <input
                type="checkbox"
                checked={filters.stack.includes(opt.value)}
                onChange={() =>
                  onChange({
                    ...filters,
                    stack: toggleArrayItem(filters.stack, opt.value),
                  })
                }
              />
              <span>{opt.label} <small>({opt.count})</small></span>
            </label>
          ))}
          {stackFacets.length === 0 ? <p className="filter-panel-hint">Nenhuma tecnologia nas vagas disponíveis.</p> : null}
          {stackFacets.length > 0 && hasStackSearch && visibleStackFacets.length === 0 ? <p className="filter-panel-hint">Nenhuma tecnologia encontrada.</p> : null}
        </div>
        {canToggleStackLimit ? (
          <button
            type="button"
            className="portal-btn portal-btn--secondary"
            data-testid={`${idPrefix}-stack-toggle`}
            aria-expanded={showAllStacks}
            onClick={() => setShowAllStacks((prev) => !prev)}
          >
            {showAllStacks
              ? "Mostrar menos"
              : `Mostrar todas (${stackFacets.length})`}
          </button>
        ) : null}
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">Modalidade</h3>
        <div className="filter-check-list">
          {WORK_MODE_FILTER_OPTIONS.map((opt) => (
            <label key={opt.value} className="filter-check-label">
              <input
                type="checkbox"
                checked={filters.workMode.includes(opt.value)}
                onChange={() =>
                  onChange({
                    ...filters,
                    workMode: toggleArrayItem(filters.workMode, opt.value),
                  })
                }
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">Senioridade</h3>
        <div className="filter-check-list">
          {SENIORITY_FILTER_OPTIONS.map((opt) => (
            <label key={opt.value} className="filter-check-label">
              <input
                type="checkbox"
                checked={filters.seniority.includes(opt.value)}
                onChange={() =>
                  onChange({
                    ...filters,
                    seniority: toggleArrayItem(filters.seniority, opt.value),
                  })
                }
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">Tipo de contrato</h3>
        <div className="filter-check-list">
          {CONTRACT_FILTER_OPTIONS.map((opt) => (
            <label key={opt.value} className="filter-check-label">
              <input
                type="checkbox"
                checked={filters.contract.includes(opt.value)}
                onChange={() =>
                  onChange({
                    ...filters,
                    contract: toggleArrayItem(filters.contract, opt.value),
                  })
                }
              />
              <span>{opt.label}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">País e localização</h3>
        <div>
          <label
            htmlFor={`${idPrefix}-country`}
            className="filter-field-label"
          >
            País
          </label>
          <select
            id={`${idPrefix}-country`}
            className="portal-select"
            value={filters.country}
            onChange={(e) =>
              onChange({ ...filters, country: e.target.value })
            }
          >
            <option value="">Todos os países</option>
            <option value="BR">Brasil (BR)</option>
            <option value="US">Estados Unidos (US)</option>
            <option value="PT">Portugal (PT)</option>
            <option value="DE">Alemanha (DE)</option>
            <option value="GB">Reino Unido (GB)</option>
          </select>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-location`}
            className="filter-field-label"
          >
            Cidade / Região
          </label>
          <input
            id={`${idPrefix}-location`}
            type="text"
            maxLength={100}
            className="portal-input"
            placeholder="Ex: São Paulo, Remoto"
            value={filters.location}
            onChange={(e) =>
              onChange({ ...filters, location: e.target.value })
            }
          />
        </div>
      </div>

      <div className="filter-group">
        <h3 className="filter-group-title">Faixa salarial</h3>
        <div className="filter-salary-grid">
          <div>
            <label
              htmlFor={`${idPrefix}-salary-min`}
              className="filter-field-label"
            >
              Mínimo
            </label>
            <input
              id={`${idPrefix}-salary-min`}
              type="number"
              min={0}
              className="portal-input"
              placeholder="5000"
              value={filters.salaryMin}
              onChange={(e) =>
                onChange({ ...filters, salaryMin: e.target.value })
              }
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-salary-max`}
              className="filter-field-label"
            >
              Máximo
            </label>
            <input
              id={`${idPrefix}-salary-max`}
              type="number"
              min={0}
              className="portal-input"
              placeholder="15000"
              value={filters.salaryMax}
              onChange={(e) =>
                onChange({ ...filters, salaryMax: e.target.value })
              }
            />
          </div>
        </div>

        <div className="filter-salary-grid">
          <div>
            <label
              htmlFor={`${idPrefix}-currency`}
              className="filter-field-label"
            >
              Moeda
            </label>
            <select
              id={`${idPrefix}-currency`}
              className="portal-select"
              value={filters.currency}
              onChange={(e) =>
                onChange({
                  ...filters,
                  currency: e.target.value as "" | "BRL" | "USD" | "EUR",
                })
              }
            >
              <option value="">Qualquer</option>
              <option value="BRL">BRL</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-period`}
              className="filter-field-label"
            >
              Período
            </label>
            <select
              id={`${idPrefix}-period`}
              className="portal-select"
              value={filters.salaryPeriod}
              onChange={(e) =>
                onChange({
                  ...filters,
                  salaryPeriod: e.target.value as
                    | ""
                    | Exclude<SalaryPeriod, "unknown">,
                })
              }
            >
              <option value="">Qualquer</option>
              <option value="month">/mês</option>
              <option value="year">/ano</option>
              <option value="hour">/hora</option>
            </select>
          </div>
        </div>

        <label className="filter-check-label">
          <input
            type="checkbox"
            checked={filters.hasSalary}
            onChange={(e) =>
              onChange({ ...filters, hasSalary: e.target.checked })
            }
          />
          <span>Apenas com salário informado</span>
        </label>
      </div>

      {availableSourceKeys.length > 0 ? (
        <div className="filter-group">
          <h3 className="filter-group-title">Portal de origem</h3>
          <div className="filter-check-list">
            {availableSourceKeys.map((key) => (
              <label key={key} className="filter-check-label">
                <input
                  type="checkbox"
                  checked={filters.source.includes(key)}
                  onChange={() =>
                    onChange({
                      ...filters,
                      source: toggleArrayItem(filters.source, key),
                    })
                  }
                />
                <span>{formatJobSourceLabel(key)}</span>
              </label>
            ))}
          </div>
        </div>
      ) : null}

      <div className="filter-group">
        <label htmlFor={`${idPrefix}-posted`} className="filter-group-title">
          Publicado em
        </label>
        <select
          id={`${idPrefix}-posted`}
          className="portal-select"
          value={filters.postedRange}
          onChange={(e) =>
            onChange({
              ...filters,
              postedRange: e.target.value as PostedRangeOption,
            })
          }
        >
          <option value="">Qualquer data</option>
          <option value="24h">Últimas 24h</option>
          <option value="3d">Últimos 3 dias</option>
          <option value="7d">Últimos 7 dias</option>
          <option value="30d">Últimos 30 dias</option>
        </select>
      </div>

      <div className="filter-group">
        <button
          type="button"
          className="portal-btn portal-btn--secondary"
          onClick={onClearAll}
        >
          Limpar filtros
        </button>
      </div>
    </div>
  );
}
