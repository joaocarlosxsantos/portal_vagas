import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  Tier1JobSourceKey,
  WorkMode,
} from "@/db/contracts";
import type { Locale } from "@/i18n/types";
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

const CONTRACT_LABELS: Record<Locale, Record<ContractType, string>> = {
  "pt-BR": {
    pj: "PJ",
    clt: "CLT",
    freelance: "Freelance",
    other: "Outro",
    unknown: "Não especificado",
  },
  en: {
    pj: "PJ (Contractor)",
    clt: "CLT",
    freelance: "Freelance",
    other: "Other",
    unknown: "Not specified",
  },
};

const WORK_MODE_LABELS: Record<Locale, Record<WorkMode, string>> = {
  "pt-BR": {
    remote: "Remoto",
    hybrid: "Híbrido",
    onsite: "Presencial",
    unknown: "Modalidade não informada",
  },
  en: {
    remote: "Remote",
    hybrid: "Hybrid",
    onsite: "On-site",
    unknown: "Work mode not specified",
  },
};

const SENIORITY_LABELS: Record<Locale, Record<SeniorityLevel, string>> = {
  "pt-BR": {
    intern: "Estágio",
    trainee: "Trainee",
    junior: "Júnior",
    mid: "Pleno",
    senior: "Sênior",
    lead: "Lead / Staff",
    unknown: "Não especificado",
  },
  en: {
    intern: "Intern",
    trainee: "Trainee",
    junior: "Junior",
    mid: "Mid-level",
    senior: "Senior",
    lead: "Lead / Staff",
    unknown: "Not specified",
  },
};

const SALARY_PERIOD_LABELS: Record<Locale, Record<SalaryPeriod, string>> = {
  "pt-BR": {
    hour: "/hora",
    month: "/mês",
    year: "/ano",
    unknown: "",
  },
  en: {
    hour: "/hr",
    month: "/mo",
    year: "/yr",
    unknown: "",
  },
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

const APPLICATION_STATUS_LABELS_BY_LOCALE: Record<
  Locale,
  Record<ApplicationStatus, string>
> = {
  "pt-BR": APPLICATION_STATUS_LABELS,
  en: {
    none: "Saved",
    opened: "Link opened",
    applied: "Applied",
    interview: "Interviewing",
    offer: "Offer",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    archived: "Archived",
  },
};

const SOURCE_FRESHNESS_LABELS: Record<
  Locale,
  Record<SourceFreshnessState, string>
> = {
  "pt-BR": {
    fresh: "Atualizada",
    stale: "Desatualizada",
    refreshing: "Atualizando",
    unavailable: "Aguardando coleta",
    disabled: "Desabilitada",
  },
  en: {
    fresh: "Fresh",
    stale: "Stale",
    refreshing: "Refreshing",
    unavailable: "Awaiting sync",
    disabled: "Disabled",
  },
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

export function formatContractLabel(
  value: ContractType,
  locale: Locale = "pt-BR"
): string {
  return CONTRACT_LABELS[locale][value] ?? value;
}

export function formatWorkModeLabel(
  value: WorkMode,
  locale: Locale = "pt-BR"
): string {
  return WORK_MODE_LABELS[locale][value] ?? value;
}

export function formatSeniorityLabel(
  value: SeniorityLevel,
  locale: Locale = "pt-BR"
): string {
  return SENIORITY_LABELS[locale][value] ?? value;
}

export function formatStatusLabel(
  value: ApplicationStatus,
  locale: Locale = "pt-BR"
): string {
  return APPLICATION_STATUS_LABELS_BY_LOCALE[locale][value] ?? value;
}

export function formatFreshnessStateLabel(
  value: SourceFreshnessState,
  locale: Locale = "pt-BR"
): string {
  return SOURCE_FRESHNESS_LABELS[locale][value] ?? value;
}

export function formatSalaryRange(
  salary: JobSalaryDto | null,
  locale: Locale = "pt-BR"
): string {
  const notSpecified =
    locale === "en" ? "Salary not specified" : "Salário não informado";
  if (!salary || (salary.min === null && salary.max === null)) {
    return notSpecified;
  }

  const fmt = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: salary.currency,
    maximumFractionDigits: 0,
  });

  const minVal = salary.min !== null ? Number(salary.min) : null;
  const maxVal = salary.max !== null ? Number(salary.max) : null;
  const period = SALARY_PERIOD_LABELS[locale][salary.period] ?? "";

  if (minVal !== null && maxVal !== null) {
    if (minVal === maxVal) {
      return `${fmt.format(minVal)}${period}`;
    }
    return `${fmt.format(minVal)} – ${fmt.format(maxVal)}${period}`;
  }
  if (minVal !== null) {
    return locale === "en"
      ? `From ${fmt.format(minVal)}${period}`
      : `A partir de ${fmt.format(minVal)}${period}`;
  }
  if (maxVal !== null) {
    return locale === "en"
      ? `Up to ${fmt.format(maxVal)}${period}`
      : `Até ${fmt.format(maxVal)}${period}`;
  }
  return notSpecified;
}

export function formatRelativeUtcDate(
  isoString: string | null,
  referenceNowMs: number = Date.now(),
  locale: Locale = "pt-BR"
): string {
  if (!isoString) {
    return locale === "en" ? "Date not specified" : "Data não informada";
  }
  const time = Date.parse(isoString);
  if (Number.isNaN(time)) {
    return locale === "en" ? "Invalid date" : "Data inválida";
  }

  const diffMs = referenceNowMs - time;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) {
    return locale === "en" ? "now" : "agora";
  }
  if (diffMin < 60) {
    return locale === "en" ? `${diffMin} min ago` : `há ${diffMin} min`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return locale === "en" ? `${diffHours}h ago` : `há ${diffHours}h`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 30) {
    return locale === "en" ? `${diffDays}d ago` : `há ${diffDays}d`;
  }

  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(time));
}

export function formatFullDateTimePtBr(
  isoString: string | null,
  locale: Locale = "pt-BR"
): string {
  if (!isoString) {
    return "";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
