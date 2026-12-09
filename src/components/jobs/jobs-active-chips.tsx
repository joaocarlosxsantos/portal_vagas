"use client";

import { X } from "lucide-react";
import type {
  ContractType,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import {
  formatContractLabel,
  formatSeniorityLabel,
  formatWorkModeLabel,
} from "@/lib/client/jobs-format";
import type { JobsFilterUiState } from "@/components/jobs/jobs-filters-panel";

export type ActiveChipDescriptor =
  | { id: string; label: string; kind: "q" }
  | { id: string; label: string; kind: "stack"; value: string }
  | { id: string; label: string; kind: "workMode"; value: WorkMode }
  | { id: string; label: string; kind: "seniority"; value: SeniorityLevel }
  | { id: string; label: string; kind: "contract"; value: ContractType }
  | { id: string; label: string; kind: "country" }
  | { id: string; label: string; kind: "location" }
  | { id: string; label: string; kind: "salary" }
  | { id: string; label: string; kind: "source"; value: string }
  | { id: string; label: string; kind: "postedRange" };

export function buildActiveChips(
  appliedQuery: string,
  filters: JobsFilterUiState
): ActiveChipDescriptor[] {
  const chips: ActiveChipDescriptor[] = [];

  if (appliedQuery.trim()) {
    chips.push({
      id: "q",
      label: `Busca: ${appliedQuery.trim()}`,
      kind: "q",
    });
  }
  for (const tag of filters.stack) {
    chips.push({
      id: `stack-${tag}`,
      label: `Stack: ${tag}`,
      kind: "stack",
      value: tag,
    });
  }
  for (const wm of filters.workMode) {
    chips.push({
      id: `wm-${wm}`,
      label: formatWorkModeLabel(wm),
      kind: "workMode",
      value: wm,
    });
  }
  for (const sen of filters.seniority) {
    chips.push({
      id: `sen-${sen}`,
      label: formatSeniorityLabel(sen),
      kind: "seniority",
      value: sen,
    });
  }
  for (const c of filters.contract) {
    chips.push({
      id: `contract-${c}`,
      label: formatContractLabel(c),
      kind: "contract",
      value: c,
    });
  }
  if (filters.country) {
    chips.push({
      id: "country",
      label: `País: ${filters.country}`,
      kind: "country",
    });
  }
  if (filters.location.trim()) {
    chips.push({
      id: "location",
      label: `Local: ${filters.location.trim()}`,
      kind: "location",
    });
  }
  if (filters.salaryMin || filters.salaryMax || filters.hasSalary) {
    chips.push({
      id: "salary",
      label: filters.hasSalary ? "Com salário" : "Faixa salarial",
      kind: "salary",
    });
  }
  for (const src of filters.source) {
    chips.push({
      id: `src-${src}`,
      label: `Portal: ${src}`,
      kind: "source",
      value: src,
    });
  }
  if (filters.postedRange) {
    chips.push({
      id: "posted",
      label: `Período: ${filters.postedRange}`,
      kind: "postedRange",
    });
  }
  return chips;
}

export function applyChipRemoval(
  chip: ActiveChipDescriptor,
  filters: JobsFilterUiState
): JobsFilterUiState | null {
  switch (chip.kind) {
    case "q":
      return null;
    case "stack":
      return {
        ...filters,
        stack: filters.stack.filter((x) => x !== chip.value),
      };
    case "workMode":
      return {
        ...filters,
        workMode: filters.workMode.filter((x) => x !== chip.value),
      };
    case "seniority":
      return {
        ...filters,
        seniority: filters.seniority.filter((x) => x !== chip.value),
      };
    case "contract":
      return {
        ...filters,
        contract: filters.contract.filter((x) => x !== chip.value),
      };
    case "country":
      return { ...filters, country: "" };
    case "location":
      return { ...filters, location: "" };
    case "salary":
      return {
        ...filters,
        salaryMin: "",
        salaryMax: "",
        hasSalary: false,
      };
    case "source":
      return {
        ...filters,
        source: filters.source.filter((x) => x !== chip.value),
      };
    case "postedRange":
      return { ...filters, postedRange: "" };
  }
}

interface JobsActiveChipsBarProps {
  chips: ActiveChipDescriptor[];
  onRemoveChip: (chip: ActiveChipDescriptor) => void;
  onClearAll: () => void;
}

export function JobsActiveChipsBar({
  chips,
  onRemoveChip,
  onClearAll,
}: JobsActiveChipsBarProps) {
  if (chips.length === 0) {
    return null;
  }

  return (
    <div
      className="active-chips-bar"
      aria-label="Filtros ativos selecionados"
    >
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="active-chip-btn"
          onClick={() => onRemoveChip(chip)}
          aria-label={`Remover filtro ${chip.label}`}
        >
          <span>{chip.label}</span>
          <X size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      ))}
      <button
        type="button"
        className="portal-btn portal-btn--secondary"
        onClick={onClearAll}
      >
        Limpar filtros
      </button>
    </div>
  );
}
