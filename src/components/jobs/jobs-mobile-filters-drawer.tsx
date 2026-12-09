"use client";

import type { StackFacet } from "@/services/jobs/stack-tags";
import {
  JobsFiltersPanel,
  type JobsFilterUiState,
} from "@/components/jobs/jobs-filters-panel";
import { ModalDialog } from "@/components/ui/modal-dialog";

interface JobsMobileFiltersDrawerProps {
  open: boolean;
  onClose: () => void;
  filters: JobsFilterUiState;
  stackFacets: StackFacet[];
  availableSourceKeys: string[];
  onChange: (next: JobsFilterUiState) => void;
  onClearAll: () => void;
  isSearching: boolean;
  resultsCount: number;
  hasMore: boolean;
  completedSearchCount: number;
  lastUpdatedTime: string | null;
  errorMessage: string | null;
}

export function JobsMobileFiltersDrawer({
  open,
  onClose,
  filters,
  stackFacets,
  availableSourceKeys,
  onChange,
  onClearAll,
  isSearching,
  resultsCount,
  hasMore,
  completedSearchCount,
  lastUpdatedTime,
  errorMessage,
}: JobsMobileFiltersDrawerProps) {
  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Filtros de vagas"
      variant="drawer"
      closeLabel="Fechar filtros"
      footer={
        <>
          <button
            type="button"
            className="portal-btn portal-btn--secondary"
            onClick={onClearAll}
          >
            Limpar filtros
          </button>
          <button
            type="button"
            className="portal-btn portal-btn--primary"
            onClick={onClose}
          >
            Ver resultados
          </button>
        </>
      }
    >
      <JobsFiltersPanel
        idPrefix="mobile"
        filters={filters}
        stackFacets={stackFacets}
        availableSourceKeys={availableSourceKeys}
        onChange={onChange}
        onClearAll={onClearAll}
        isSearching={isSearching}
        resultsCount={resultsCount}
        hasMore={hasMore}
        completedSearchCount={completedSearchCount}
        lastUpdatedTime={lastUpdatedTime}
        errorMessage={errorMessage}
        announceStatus={open}
      />
    </ModalDialog>
  );
}
