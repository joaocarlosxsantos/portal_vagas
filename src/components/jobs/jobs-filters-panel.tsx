"use client";

import type {
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import type { ClientJobsSearchParams } from "@/lib/client/jobs-api";
import { useLocale, useT } from "@/i18n/client";
import {
  formatContractLabel,
  formatJobSourceLabel,
  formatSeniorityLabel,
  formatWorkModeLabel,
} from "@/lib/client/jobs-format";
import type { StackFacet } from "@/services/jobs/stack-tags";
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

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

interface CollapsibleFilterGroupProps {
  id: string;
  title: string;
  defaultOpen?: boolean;
  activeCount?: number;
  children: ReactNode;
}

function CollapsibleFilterGroup({
  id,
  title,
  defaultOpen = false,
  activeCount = 0,
  children,
}: CollapsibleFilterGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = `${id}-content`;

  return (
    <div className="filter-group">
      <button
        type="button"
        className="filter-group-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="filter-group-title">
          <span>{title}</span>
          {activeCount > 0 ? (
            <span className="filter-group-count">{activeCount}</span>
          ) : null}
        </span>
        <ChevronDown
          size={16}
          strokeWidth={2}
          className={
            open
              ? "filter-group-chevron filter-group-chevron--open"
              : "filter-group-chevron"
          }
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div id={contentId} className="filter-group-body">
          {children}
        </div>
      ) : null}
    </div>
  );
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
  const t = useT();
  const locale = useLocale();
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
  const jobWord =
    resultsCount === 1
      ? t("jobs.toolbar.jobSingular")
      : t("jobs.toolbar.jobPlural");

  return (
    <div className="filter-groups">
      <div className="filter-panel-feedback">
        <p className="filter-panel-hint">{t("jobs.filters.autoUpdateHint")}</p>
        {isSearching ? (
          <div
            className="filter-panel-busy"
            data-testid={`${idPrefix}-filter-searching`}
          >
            <progress
              aria-label={t("jobs.toolbar.searchingJobsAria")}
              className="portal-progress-inline"
            />
            <span>{t("jobs.toolbar.searching")}</span>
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
            ? `${t("jobs.toolbar.searchDonePrefix")}${lastUpdatedTime ? t("jobs.toolbar.searchDoneAt", { time: lastUpdatedTime }) : ""} · ${resultsCount} ${jobWord}${hasMore ? "+" : ""}`
            : ""}
        </p>
      </div>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-stack`}
        title={t("jobs.filters.stackTitle")}
        defaultOpen
        activeCount={filters.stack.length}
      >
        {stackFacets.length > INITIAL_STACK_FACETS_LIMIT ? (
          <input
            className="portal-input stack-filter-search"
            type="search"
            aria-label={t("jobs.filters.stackSearchAria")}
            placeholder={t("jobs.filters.stackSearchPlaceholder")}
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
          {stackFacets.length === 0 ? (
            <p className="filter-panel-hint">
              {t("jobs.filters.noStacksAvailable")}
            </p>
          ) : null}
          {stackFacets.length > 0 && hasStackSearch && visibleStackFacets.length === 0 ? (
            <p className="filter-panel-hint">
              {t("jobs.filters.noStacksFound")}
            </p>
          ) : null}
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
              ? t("jobs.filters.showLess")
              : t("jobs.filters.showAll", { count: stackFacets.length })}
          </button>
        ) : null}
      </CollapsibleFilterGroup>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-workmode`}
        title={t("jobs.filters.workModeTitle")}
        defaultOpen
        activeCount={filters.workMode.length}
      >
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
              <span>{formatWorkModeLabel(opt.value, locale)}</span>
            </label>
          ))}
        </div>
      </CollapsibleFilterGroup>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-seniority`}
        title={t("jobs.filters.seniorityTitle")}
        defaultOpen
        activeCount={filters.seniority.length}
      >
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
              <span>{formatSeniorityLabel(opt.value, locale)}</span>
            </label>
          ))}
        </div>
      </CollapsibleFilterGroup>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-contract`}
        title={t("jobs.filters.contractTitle")}
        activeCount={filters.contract.length}
      >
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
              <span>{formatContractLabel(opt.value, locale)}</span>
            </label>
          ))}
        </div>
      </CollapsibleFilterGroup>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-location`}
        title={t("jobs.filters.countryLocationTitle")}
        activeCount={(filters.country ? 1 : 0) + (filters.location.trim() ? 1 : 0)}
      >
        <div>
          <label
            htmlFor={`${idPrefix}-country`}
            className="filter-field-label"
          >
            {t("jobs.filters.countryLabel")}
          </label>
          <select
            id={`${idPrefix}-country`}
            className="portal-select"
            value={filters.country}
            onChange={(e) =>
              onChange({ ...filters, country: e.target.value })
            }
          >
            <option value="">{t("jobs.filters.allCountries")}</option>
            <option value="BR">{t("jobs.filters.countries.BR")}</option>
            <option value="US">{t("jobs.filters.countries.US")}</option>
            <option value="PT">{t("jobs.filters.countries.PT")}</option>
            <option value="DE">{t("jobs.filters.countries.DE")}</option>
            <option value="GB">{t("jobs.filters.countries.GB")}</option>
          </select>
        </div>
        <div>
          <label
            htmlFor={`${idPrefix}-location`}
            className="filter-field-label"
          >
            {t("jobs.filters.locationLabel")}
          </label>
          <input
            id={`${idPrefix}-location`}
            type="text"
            maxLength={100}
            className="portal-input"
            placeholder={t("jobs.filters.locationPlaceholder")}
            value={filters.location}
            onChange={(e) =>
              onChange({ ...filters, location: e.target.value })
            }
          />
        </div>
      </CollapsibleFilterGroup>

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-salary`}
        title={t("jobs.filters.salaryRangeTitle")}
        activeCount={
          filters.salaryMin || filters.salaryMax || filters.hasSalary ? 1 : 0
        }
      >
        <div className="filter-salary-grid">
          <div>
            <label
              htmlFor={`${idPrefix}-salary-min`}
              className="filter-field-label"
            >
              {t("jobs.filters.salaryMin")}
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
              {t("jobs.filters.salaryMax")}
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
              {t("jobs.filters.currency")}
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
              <option value="">{t("jobs.filters.any")}</option>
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
              {t("jobs.filters.period")}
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
              <option value="">{t("jobs.filters.any")}</option>
              <option value="month">{t("jobs.filters.periodMonth")}</option>
              <option value="year">{t("jobs.filters.periodYear")}</option>
              <option value="hour">{t("jobs.filters.periodHour")}</option>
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
          <span>{t("jobs.filters.onlyWithSalary")}</span>
        </label>
      </CollapsibleFilterGroup>

      {availableSourceKeys.length > 0 ? (
        <CollapsibleFilterGroup
          id={`${idPrefix}-group-source`}
          title={t("jobs.filters.sourceTitle")}
          activeCount={filters.source.length}
        >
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
        </CollapsibleFilterGroup>
      ) : null}

      <CollapsibleFilterGroup
        id={`${idPrefix}-group-posted`}
        title={t("jobs.filters.postedAtTitle")}
        activeCount={filters.postedRange ? 1 : 0}
      >
        <label htmlFor={`${idPrefix}-posted`} className="visually-hidden">
          {t("jobs.filters.postedAtTitle")}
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
          <option value="">{t("jobs.filters.anyDate")}</option>
          <option value="24h">{t("jobs.filters.posted24h")}</option>
          <option value="3d">{t("jobs.filters.posted3d")}</option>
          <option value="7d">{t("jobs.filters.posted7d")}</option>
          <option value="30d">{t("jobs.filters.posted30d")}</option>
        </select>
      </CollapsibleFilterGroup>

      <div className="filter-group">
        <button
          type="button"
          className="portal-btn portal-btn--secondary"
          onClick={onClearAll}
        >
          {t("jobs.filters.clearFilters")}
        </button>
      </div>
    </div>
  );
}
