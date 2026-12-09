"use client";

import type { FormEvent, RefObject } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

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
  return (
    <>
      <form className="search-form-row" onSubmit={onSubmitSearch}>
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
            onChange={(e) => onQueryInputChange(e.target.value)}
            maxLength={200}
            enterKeyHint="search"
          />
          {queryInput.length > 0 ? (
            <button
              type="button"
              className="search-clear-btn"
              onClick={onClearQuery}
              aria-label="Limpar busca"
            >
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <button
          type="submit"
          className="portal-btn portal-btn--primary"
          data-testid="jobs-search-submit"
        >
          {isSearching ? "Buscando..." : "Buscar"}
        </button>
      </form>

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
          <span>Filtros ({activeChipsCount})</span>
        </button>
        {refreshing ? (
          <span
            className="vagas-mobile-busy"
            data-testid="mobile-bar-searching"
          >
            Buscando...
          </span>
        ) : null}
      </div>

      <div className="results-toolbar">
        <div className="results-meta">
          <span className="results-count">
            {initialLoading ? (
              "Carregando catálogo..."
            ) : refreshing ? (
              <span
                className="results-searching-inline"
                data-testid="results-searching"
              >
                <progress
                  aria-label="Buscando vagas"
                  className="portal-progress-inline"
                />
                <span>Buscando...</span>
              </span>
            ) : errorState ? (
              itemsCount > 0 ? (
                `${itemsCount} ${itemsCount === 1 ? "vaga exibida" : "vagas exibidas"} (atualização falhou)`
              ) : (
                "Não foi possível atualizar o catálogo"
              )
            ) : (
              `${itemsCount} ${itemsCount === 1 ? "vaga exibida" : "vagas exibidas"}${hasMore ? "+" : ""}`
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
              ? `Busca concluída${lastUpdatedTime ? ` às ${lastUpdatedTime}` : ""} · ${itemsCount} ${itemsCount === 1 ? "vaga" : "vagas"}${hasMore ? "+" : ""}`
              : ""}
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
            onChange={(e) => onSortChange(e.target.value as JobsSortOption)}
          >
            <option value="newest">Mais recentes</option>
            <option value="relevance">Maior aderência</option>
            <option value="salary_desc">Maior salário</option>
          </select>
        </div>
      </div>
    </>
  );
}
