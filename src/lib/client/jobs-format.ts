import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  Tier1JobSourceKey,
  WorkMode,
} from "@/db/contracts";
import type { JobSalaryDto, SourceFreshnessState } from "@/services/jobs/dto";

export const SOURCE_LABELS: Record<Tier1JobSourceKey | string, string> = {
  gupy: "Gupy",
  jobgether: "Jobgether",
  freehire: "FreeHire",
  "github-issues-br": "GitHub Issues BR",
  inhire: "InHire",
  remoteok: "RemoteOK",
  himalayas: "Himalayas",
  jobicy: "Jobicy",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  geekhunter: "GeekHunter",
  programathor: "ProgramaThor",
};

export function formatJobSourceLabel(key: string): string {
  return SOURCE_LABELS[key] ?? key;
}

const CONTRACT_LABELS: Record<ContractType, string> = {
  pj: "PJ",
  clt: "CLT",
  freelance: "Freelance",
  other: "Outro",
  unknown: "Não especificado",
};

const WORK_MODE_LABELS: Record<WorkMode, string> = {
  remote: "Remoto",
  hybrid: "Híbrido",
  onsite: "Presencial",
  unknown: "Modalidade não informada",
};

const SENIORITY_LABELS: Record<SeniorityLevel, string> = {
  intern: "Estágio",
  trainee: "Trainee",
  junior: "Júnior",
  mid: "Pleno",
  senior: "Sênior",
  lead: "Lead / Staff",
  unknown: "Não especificado",
};

const SALARY_PERIOD_LABELS: Record<SalaryPeriod, string> = {
  hour: "/hora",
  month: "/mês",
  year: "/ano",
  unknown: "",
};

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  none: "Salva",
  opened: "Link aberto",
  applied: "Candidatada",
  interview: "Em entrevista",
  offer: "Proposta",
  rejected: "Recusada",
  withdrawn: "Desistência",
  archived: "Arquivada",
};

const SOURCE_FRESHNESS_LABELS: Record<SourceFreshnessState, string> = {
  fresh: "Atualizada",
  stale: "Desatualizada",
  refreshing: "Atualizando",
  unavailable: "Aguardando coleta",
  disabled: "Desabilitada",
};

const SAFE_CLIENT_BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

/**
 * Garante na camada client-side que URLs de vaga/atribuição sejam estritamente HTTPS público
 * (nunca javascript:, data:, http:, localhost, IP ou credenciais embutidas).
 */
export function sanitizeClientExternalHttpsUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 2048 ||
    !/^https:\/\//i.test(trimmed) ||
    /[^\u0021-\u007e]/.test(trimmed)
  ) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    !host.includes(".") ||
    host.startsWith("[") ||
    host.includes(":") ||
    SAFE_CLIENT_BLOCKED_HOSTS.has(host) ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    /^(?:0x[0-9a-f]+|0[0-7]*|\d+)(?:\.(?:0x[0-9a-f]+|0[0-7]*|\d+))*$/i.test(
      host
    ) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".arpa")
  ) {
    return null;
  }

  const labels = host.split(".");
  if (labels.some((l) => l.length === 0 || l.startsWith("xn--"))) {
    return null;
  }

  return parsed.toString();
}

export function sanitizeLinkRel(): string {
  return "noopener noreferrer";
}

export function formatContractLabel(value: ContractType): string {
  return CONTRACT_LABELS[value] ?? value;
}

export function formatWorkModeLabel(value: WorkMode): string {
  return WORK_MODE_LABELS[value] ?? value;
}

export function formatSeniorityLabel(value: SeniorityLevel): string {
  return SENIORITY_LABELS[value] ?? value;
}

export function formatStatusLabel(value: ApplicationStatus): string {
  return APPLICATION_STATUS_LABELS[value] ?? value;
}

export function formatFreshnessStateLabel(value: SourceFreshnessState): string {
  return SOURCE_FRESHNESS_LABELS[value] ?? value;
}

export function formatSalaryRange(salary: JobSalaryDto | null): string {
  if (!salary || (salary.min === null && salary.max === null)) {
    return "Salário não informado";
  }

  const fmt = new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: salary.currency,
    maximumFractionDigits: 0,
  });

  const minVal = salary.min !== null ? Number(salary.min) : null;
  const maxVal = salary.max !== null ? Number(salary.max) : null;
  const period = SALARY_PERIOD_LABELS[salary.period] ?? "";

  if (minVal !== null && maxVal !== null) {
    if (minVal === maxVal) {
      return `${fmt.format(minVal)}${period}`;
    }
    return `${fmt.format(minVal)} – ${fmt.format(maxVal)}${period}`;
  }
  if (minVal !== null) {
    return `A partir de ${fmt.format(minVal)}${period}`;
  }
  if (maxVal !== null) {
    return `Até ${fmt.format(maxVal)}${period}`;
  }
  return "Salário não informado";
}

export function formatRelativeUtcDate(
  isoString: string | null,
  referenceNowMs: number = Date.now()
): string {
  if (!isoString) {
    return "Data não informada";
  }
  const time = Date.parse(isoString);
  if (Number.isNaN(time)) {
    return "Data inválida";
  }

  const diffMs = referenceNowMs - time;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) {
    return "agora";
  }
  if (diffMin < 60) {
    return `há ${diffMin} min`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `há ${diffHours}h`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 30) {
    return `há ${diffDays}d`;
  }

  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(time));
}

export function formatFullDateTimePtBr(isoString: string | null): string {
  if (!isoString) {
    return "";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
