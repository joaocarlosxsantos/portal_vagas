import { z } from "zod";
import {
  APPLICATION_STATUSES,
  CONTRACT_TYPES,
  SENIORITY_LEVELS,
  WORK_MODES,
  type ApplicationStatus,
  type ContractType,
  type SalaryPeriod,
  type SeniorityLevel,
  type WorkMode,
} from "@/db/contracts";
import { ValidationError } from "@/lib/errors";

export const MAX_ARRAY_FILTER_ITEMS = 10;
export const DEFAULT_JOBS_LIMIT = 20;
export const MAX_JOBS_LIMIT = 50;
export const MAX_CURSOR_LENGTH = 2048;

export const JOB_SORT_OPTIONS = ["newest", "relevance", "salary_desc"] as const;
export type JobSortOption = (typeof JOB_SORT_OPTIONS)[number];

export const JOB_ACTIONS_KINDS = ["all", "saved", "opened"] as const;
export type JobActionsKind = (typeof JOB_ACTIONS_KINDS)[number];

export const STACK_ALIAS_MAP: Readonly<Record<string, string>> = {
  "asp.net": "aspnet",
  "asp.net core": "aspnetcore",
  "aspnet core": "aspnetcore",
  "c#": "csharp",
  csharp: "csharp",
  "c-sharp": "csharp",
  ".net": "dotnet",
  dotnet: "dotnet",
  "dot-net": "dotnet",
  "node.js": "nodejs",
  nodejs: "nodejs",
  node: "nodejs",
  "next.js": "nextjs",
  nextjs: "nextjs",
  next: "nextjs",
  "objective-c": "objectivec",
  reactjs: "react",
  "react.js": "react",
  react: "react",
  ts: "typescript",
  typescript: "typescript",
  js: "javascript",
  javascript: "javascript",
  postgres: "postgresql",
  postgresql: "postgresql",
  sqlserver: "sqlserver",
  "sql-server": "sqlserver",
  "sql server": "sqlserver",
  "go lang": "go",
  golang: "go",
  go: "go",
  k8s: "kubernetes",
  kubernetes: "kubernetes",
  springboot: "spring",
  "spring boot": "spring",
  spring: "spring",
};

const CANONICAL_TAG_VARIANTS: Record<string, readonly string[]> = {
  aspnet: ["aspnet", "ASP.NET", "asp.net"],
  aspnetcore: ["aspnetcore", "ASP.NET Core", "asp.net core", "aspnet core"],
  csharp: ["csharp", "C#", "c#", "CSharp", "c-sharp"],
  dotnet: ["dotnet", ".NET", ".net", "dot-net"],
  nodejs: ["nodejs", "Node.js", "node.js", "node"],
  nextjs: ["nextjs", "Next.js", "next.js", "next"],
  objectivec: ["objectivec", "Objective-C", "objective-c"],
  react: ["react", "React", "React.js", "ReactJS", "reactjs"],
  typescript: ["typescript", "TypeScript", "ts", "TS"],
  javascript: ["javascript", "JavaScript", "js", "JS"],
  postgresql: ["postgresql", "PostgreSQL", "postgres", "Postgres"],
  sqlserver: ["sqlserver", "SQL Server", "sql-server", "sql server"],
  go: ["go", "Go", "golang", "Golang", "go lang", "Go Lang"],
  kubernetes: ["kubernetes", "Kubernetes", "k8s"],
  python: ["python", "Python"],
  java: ["java", "Java"],
  spring: ["spring", "Spring", "Spring Boot", "spring boot", "springboot"],
  docker: ["docker", "Docker"],
  redis: ["redis", "Redis"],
  aws: ["aws", "AWS"],
  css: ["css", "CSS"],
  sql: ["sql", "SQL"],
  grpc: ["grpc", "gRPC"],
  fastapi: ["fastapi", "FastAPI"],
};

export interface ParsedSearchText {
  rawQuery: string;
  aliasCanonicalTags: string[];
  textQuery: string;
}

export interface NormalizedJobsSearchFilters {
  q: string | null;
  aliasTags: string[];
  textQuery: string | null;
  stack: string[];
  contracts: ContractType[];
  workModes: WorkMode[];
  seniorities: SeniorityLevel[];
  sources: string[];
  country: string | null;
  location: string | null;
  salaryMin: string | null;
  salaryMax: string | null;
  currency: string | null;
  salaryPeriod: Exclude<SalaryPeriod, "unknown"> | null;
  hasSalary: boolean | null;
  postedAfter: string | null;
  hideApplied: boolean;
  sort: JobSortOption;
  effectiveSort: JobSortOption;
  limit: number;
  cursor: string | null;
}

export interface NormalizedDemoJobsFilters {
  q: string | null;
  stack: string[];
  workModes: WorkMode[];
}

export interface NormalizedUserJobActionsFilters {
  kind: JobActionsKind;
  status: ApplicationStatus | null;
  q: string | null;
  limit: number;
  cursor: string | null;
}

export const jobIdParamSchema = z.string().uuid();

export const putSavedJobBodySchema = z
  .object({
    saved: z.boolean(),
  })
  .strict();

export const postApplyClickBodySchema = z.object({}).strict();

export const patchJobStatusBodySchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES),
  })
  .strict();

export function normalizeStackTag(raw: string): string {
  if (raw.includes("\u0000")) {
    throw new ValidationError("Filtro stack inválido.", undefined, {
      stack: "Caracteres de controle não são permitidos.",
    });
  }

  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    throw new ValidationError("Filtro stack inválido.", undefined, {
      stack: "Tag não pode ser vazia.",
    });
  }

  if (cleaned.length > 40) {
    throw new ValidationError("Filtro stack muito longo.", undefined, {
      stack: "Tag deve ter no máximo 40 caracteres.",
    });
  }

  const mapped = STACK_ALIAS_MAP[cleaned];
  if (mapped) {
    return mapped;
  }

  if (!/^[a-z0-9][a-z0-9.+_-]{0,39}$/.test(cleaned)) {
    throw new ValidationError("Filtro stack inválido.", undefined, {
      stack: "Tag contém caracteres inválidos.",
    });
  }

  return cleaned;
}

export function expandCanonicalTagToDbVariants(canonicalTag: string): string[] {
  const known = CANONICAL_TAG_VARIANTS[canonicalTag];
  if (known) {
    return Array.from(new Set(known));
  }

  const titled =
    canonicalTag.charAt(0).toUpperCase() + canonicalTag.slice(1).toLowerCase();
  return Array.from(new Set([canonicalTag, titled, canonicalTag.toUpperCase()]));
}

export function parseSearchTextWithAliases(rawQ: string): ParsedSearchText {
  const trimmed = rawQ.trim();
  if (!trimmed) {
    return { rawQuery: "", aliasCanonicalTags: [], textQuery: "" };
  }

  const csharpPattern = /(?:^|[\s,(/"'])(c#)(?=$|[\s,)/;.!?"'])/gi;
  const dotnetPattern = /(?:^|[\s,(/"'])(\.net)(?=$|[\s,)/;.!?"'])/gi;

  const hasCsharp = csharpPattern.test(trimmed);
  csharpPattern.lastIndex = 0;
  const hasDotnet = dotnetPattern.test(trimmed);
  dotnetPattern.lastIndex = 0;

  const hasAlias = hasCsharp || hasDotnet;
  if (hasAlias) {
    const hasAmbiguousOperators =
      /\bOR\b/i.test(trimmed) || /(?:^|\s)-\S/.test(trimmed) || /"/.test(trimmed);

    if (hasAmbiguousOperators) {
      throw new ValidationError(
        "Combinação ambígua de operadores com alias técnico (.NET ou C#). Use filtros de stack ou termos simples.",
        undefined,
        {
          q: "Não combine C# ou .NET com operadores OR, negação (-) ou aspas na mesma busca.",
        }
      );
    }
  }

  const aliases = new Set<string>();
  let stripped = trimmed;

  if (hasCsharp) {
    aliases.add("csharp");
    stripped = stripped.replace(
      /(?:^|[\s,(/])c#(?=$|[\s,)/;.!?])/gi,
      (match) => (/^\s/.test(match) ? " " : "")
    );
  }

  if (hasDotnet) {
    aliases.add("dotnet");
    stripped = stripped.replace(
      /(?:^|[\s,(/])\.net(?=$|[\s,)/;.!?])/gi,
      (match) => (/^\s/.test(match) ? " " : "")
    );
  }

  const normalizedRemaining = stripped.replace(/\s+/g, " ").trim();

  return {
    rawQuery: trimmed,
    aliasCanonicalTags: Array.from(aliases).sort(),
    textQuery: normalizedRemaining,
  };
}

function assertAllowedParamsAndSingleScalars(
  searchParams: URLSearchParams,
  allowedScalars: ReadonlySet<string>,
  allowedArrays: ReadonlySet<string>
): void {
  const seenKeys = new Set<string>();
  for (const key of searchParams.keys()) {
    seenKeys.add(key);
  }

  for (const key of seenKeys) {
    if (!allowedScalars.has(key) && !allowedArrays.has(key)) {
      throw new ValidationError(
        `Parâmetro de consulta desconhecido: ${key}.`,
        undefined,
        { [key]: "Parâmetro não permitido." }
      );
    }

    const values = searchParams.getAll(key);
    if (allowedScalars.has(key) && values.length > 1) {
      throw new ValidationError(
        `Parâmetro escalar repetido não permitido: ${key}.`,
        undefined,
        { [key]: "Envie este parâmetro apenas uma vez." }
      );
    }

    if (allowedArrays.has(key) && values.length > MAX_ARRAY_FILTER_ITEMS) {
      throw new ValidationError(
        `Parâmetro ${key} excede o limite de ${MAX_ARRAY_FILTER_ITEMS} valores.`,
        undefined,
        { [key]: `Máximo de ${MAX_ARRAY_FILTER_ITEMS} valores.` }
      );
    }
  }
}

function parseOptionalScalarString(
  searchParams: URLSearchParams,
  key: string,
  maxLength: number
): string | null {
  const raw = searchParams.get(key);
  if (raw === null) {
    return null;
  }

  if (raw.includes("\u0000")) {
    throw new ValidationError(
      `Parâmetro ${key} contém caracteres inválidos.`,
      undefined,
      { [key]: "Caracteres de controle não são permitidos." }
    );
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.length > maxLength) {
    throw new ValidationError(
      `Parâmetro ${key} excede ${maxLength} caracteres.`,
      undefined,
      { [key]: `Máximo de ${maxLength} caracteres.` }
    );
  }

  return trimmed;
}

function parseOptionalBoolean(
  searchParams: URLSearchParams,
  key: string
): boolean | null {
  const raw = searchParams.get(key);
  if (raw === null || raw.trim() === "") {
    return null;
  }

  const normalized = raw.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }

  throw new ValidationError(`Parâmetro booleano inválido: ${key}.`, undefined, {
    [key]: "Use true ou false.",
  });
}

function parseArrayEnum<T extends string>(
  values: string[],
  allowed: readonly T[],
  key: string
): T[] {
  const allowedSet = new Set<string>(allowed);
  const result = new Set<T>();

  for (const raw of values) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) {
      continue;
    }
    if (!allowedSet.has(trimmed)) {
      throw new ValidationError(`Valor inválido para ${key}: ${trimmed}.`, undefined, {
        [key]: `Valor deve ser um de: ${allowed.join(", ")}.`,
      });
    }
    result.add(trimmed as T);
  }

  return Array.from(result).sort();
}

function parseArrayStacks(values: string[]): string[] {
  const result = new Set<string>();
  for (const raw of values) {
    if (!raw.trim()) {
      continue;
    }
    result.add(normalizeStackTag(raw));
  }
  return Array.from(result).sort();
}

function parseLimit(searchParams: URLSearchParams): number {
  const raw = searchParams.get("limit");
  if (raw === null || raw.trim() === "") {
    return DEFAULT_JOBS_LIMIT;
  }

  if (!/^\d+$/.test(raw.trim())) {
    throw new ValidationError("Parâmetro limit inválido.", undefined, {
      limit: `Informe um inteiro entre 1 e ${MAX_JOBS_LIMIT}.`,
    });
  }

  const parsed = Number.parseInt(raw.trim(), 10);
  if (parsed < 1 || parsed > MAX_JOBS_LIMIT) {
    throw new ValidationError("Parâmetro limit fora do intervalo.", undefined, {
      limit: `Informe um inteiro entre 1 e ${MAX_JOBS_LIMIT}.`,
    });
  }

  return parsed;
}

function parseDecimalParam(
  raw: string | null,
  key: "salary_min" | "salary_max"
): string | null {
  if (raw === null) {
    return null;
  }

  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(raw)) {
    throw new ValidationError(`Valor decimal inválido em ${key}.`, undefined, {
      [key]: "Informe um número decimal não negativo com até 2 casas.",
    });
  }

  return Number(raw).toFixed(2);
}

const DEMO_SCALAR_KEYS = new Set(["q", "work_mode"]);
const DEMO_ARRAY_KEYS = new Set(["stack"]);

export function parseDemoJobsQuery(
  searchParams: URLSearchParams
): NormalizedDemoJobsFilters {
  assertAllowedParamsAndSingleScalars(
    searchParams,
    DEMO_SCALAR_KEYS,
    DEMO_ARRAY_KEYS
  );

  const q = parseOptionalScalarString(searchParams, "q", 100);
  if (q) {
    parseSearchTextWithAliases(q);
  }

  const workModeRaw = parseOptionalScalarString(searchParams, "work_mode", 20);
  const workModes = workModeRaw
    ? parseArrayEnum([workModeRaw], WORK_MODES, "work_mode")
    : [];
  const stack = parseArrayStacks(searchParams.getAll("stack"));

  return {
    q,
    stack,
    workModes,
  };
}

const JOBS_SCALAR_KEYS = new Set([
  "q",
  "country",
  "location",
  "salary_min",
  "salary_max",
  "currency",
  "salary_period",
  "has_salary",
  "posted_after",
  "hide_applied",
  "sort",
  "limit",
  "cursor",
]);

const JOBS_ARRAY_KEYS = new Set([
  "stack",
  "contract",
  "work_mode",
  "seniority",
  "source",
]);

export function parseJobsSearchQuery(
  searchParams: URLSearchParams
): NormalizedJobsSearchFilters {
  assertAllowedParamsAndSingleScalars(
    searchParams,
    JOBS_SCALAR_KEYS,
    JOBS_ARRAY_KEYS
  );

  const q = parseOptionalScalarString(searchParams, "q", 200);
  const parsedQ = q
    ? parseSearchTextWithAliases(q)
    : { rawQuery: "", aliasCanonicalTags: [], textQuery: "" };

  const stack = parseArrayStacks(searchParams.getAll("stack"));
  const contracts = parseArrayEnum(
    searchParams.getAll("contract"),
    CONTRACT_TYPES,
    "contract"
  );
  const workModes = parseArrayEnum(
    searchParams.getAll("work_mode"),
    WORK_MODES,
    "work_mode"
  );
  const seniorities = parseArrayEnum(
    searchParams.getAll("seniority"),
    SENIORITY_LEVELS,
    "seniority"
  );

  const sourcesSet = new Set<string>();
  for (const rawSource of searchParams.getAll("source")) {
    const trimmed = rawSource.trim().toLowerCase();
    if (!trimmed) continue;
    if (!/^[a-z0-9_-]{2,64}$/.test(trimmed)) {
      throw new ValidationError("Filtro source inválido.", undefined, {
        source: "Identificador de fonte inválido.",
      });
    }
    sourcesSet.add(trimmed);
  }
  const sources = Array.from(sourcesSet).sort();

  const countryRaw = parseOptionalScalarString(searchParams, "country", 8);
  let country: string | null = null;
  if (countryRaw !== null) {
    const upper = countryRaw.toUpperCase();
    if (!/^[A-Z]{2}$/.test(upper)) {
      throw new ValidationError("Parâmetro country inválido.", undefined, {
        country: "Use código ISO-2 com 2 letras maiúsculas (ex: BR, US).",
      });
    }
    country = upper;
  }

  const location = parseOptionalScalarString(searchParams, "location", 100);

  const salaryMin = parseDecimalParam(
    parseOptionalScalarString(searchParams, "salary_min", 20),
    "salary_min"
  );
  const salaryMax = parseDecimalParam(
    parseOptionalScalarString(searchParams, "salary_max", 20),
    "salary_max"
  );

  if (
    salaryMin !== null &&
    salaryMax !== null &&
    Number(salaryMin) > Number(salaryMax)
  ) {
    throw new ValidationError("Faixa salarial inválida.", undefined, {
      salary_min: "salary_min não pode ser maior que salary_max.",
    });
  }

  const currencyRaw = parseOptionalScalarString(searchParams, "currency", 8);
  let currency: string | null = null;
  if (currencyRaw !== null) {
    const upper = currencyRaw.toUpperCase();
    if (!/^[A-Z]{3}$/.test(upper)) {
      throw new ValidationError("Parâmetro currency inválido.", undefined, {
        currency: "Use código ISO-3 (ex: BRL, USD, EUR).",
      });
    }
    currency = upper;
  }

  const periodRaw = parseOptionalScalarString(searchParams, "salary_period", 16);
  let salaryPeriod: Exclude<SalaryPeriod, "unknown"> | null = null;
  if (periodRaw !== null) {
    const lower = periodRaw.toLowerCase();
    if (lower !== "hour" && lower !== "month" && lower !== "year") {
      throw new ValidationError("Parâmetro salary_period inválido.", undefined, {
        salary_period: "Valores permitidos: hour, month, year.",
      });
    }
    salaryPeriod = lower;
  }

  const hasSalary = parseOptionalBoolean(searchParams, "has_salary");
  if (hasSalary === false && (salaryMin !== null || salaryMax !== null)) {
    throw new ValidationError(
      "Não combine has_salary=false com salary_min ou salary_max.",
      undefined,
      { has_salary: "Filtros conflitantes de salário." }
    );
  }

  if ((salaryMin !== null || salaryMax !== null) && (!currency || !salaryPeriod)) {
    const fields: Record<string, string> = {};
    if (!currency) fields.currency = "Informe currency (ISO-3).";
    if (!salaryPeriod) {
      fields.salary_period = "Informe salary_period (hour, month, year).";
    }
    throw new ValidationError(
      "Filtros salary_min e salary_max exigem currency e salary_period válidos.",
      undefined,
      fields
    );
  }

  const postedAfterRaw = parseOptionalScalarString(
    searchParams,
    "posted_after",
    40
  );
  let postedAfter: string | null = null;
  if (postedAfterRaw !== null) {
    const parsedDate = new Date(postedAfterRaw);
    if (Number.isNaN(parsedDate.getTime())) {
      throw new ValidationError("Parâmetro posted_after inválido.", undefined, {
        posted_after: "Informe uma data ISO-8601 válida.",
      });
    }
    postedAfter = parsedDate.toISOString();
  }

  const hideApplied = parseOptionalBoolean(searchParams, "hide_applied") ?? false;

  const sortRaw = parseOptionalScalarString(searchParams, "sort", 24) ?? "newest";
  if (
    sortRaw !== "newest" &&
    sortRaw !== "relevance" &&
    sortRaw !== "salary_desc"
  ) {
    throw new ValidationError("Parâmetro sort inválido.", undefined, {
      sort: "Valores permitidos: newest, relevance, salary_desc.",
    });
  }

  if (sortRaw === "salary_desc" && (!currency || !salaryPeriod)) {
    const fields: Record<string, string> = {};
    if (!currency) fields.currency = "Obrigatório para sort=salary_desc.";
    if (!salaryPeriod) {
      fields.salary_period = "Obrigatório para sort=salary_desc.";
    }
    throw new ValidationError(
      "Ordenação salary_desc exige currency e salary_period válidos.",
      undefined,
      fields
    );
  }

  const hasTextSearch = parsedQ.textQuery.length > 0;
  const effectiveSort: JobSortOption =
    sortRaw === "relevance" && !hasTextSearch ? "newest" : sortRaw;

  const limit = parseLimit(searchParams);
  const cursor = parseOptionalScalarString(
    searchParams,
    "cursor",
    MAX_CURSOR_LENGTH
  );

  return {
    q: q ? parsedQ.rawQuery : null,
    aliasTags: parsedQ.aliasCanonicalTags,
    textQuery: parsedQ.textQuery.length > 0 ? parsedQ.textQuery : null,
    stack,
    contracts,
    workModes,
    seniorities,
    sources,
    country,
    location,
    salaryMin,
    salaryMax,
    currency,
    salaryPeriod,
    hasSalary,
    postedAfter,
    hideApplied,
    sort: sortRaw,
    effectiveSort,
    limit,
    cursor,
  };
}

const ME_ACTIONS_SCALAR_KEYS = new Set([
  "kind",
  "status",
  "q",
  "limit",
  "cursor",
]);
const ME_ACTIONS_ARRAY_KEYS = new Set<string>();

export function parseUserJobActionsQuery(
  searchParams: URLSearchParams
): NormalizedUserJobActionsFilters {
  assertAllowedParamsAndSingleScalars(
    searchParams,
    ME_ACTIONS_SCALAR_KEYS,
    ME_ACTIONS_ARRAY_KEYS
  );

  const kindRaw = parseOptionalScalarString(searchParams, "kind", 16) ?? "all";
  if (kindRaw !== "all" && kindRaw !== "saved" && kindRaw !== "opened") {
    throw new ValidationError("Parâmetro kind inválido.", undefined, {
      kind: "Valores permitidos: all, saved, opened.",
    });
  }

  const statusRaw = parseOptionalScalarString(searchParams, "status", 24);
  let status: ApplicationStatus | null = null;
  if (statusRaw !== null) {
    if (!(APPLICATION_STATUSES as readonly string[]).includes(statusRaw)) {
      throw new ValidationError("Parâmetro status inválido.", undefined, {
        status: `Valores permitidos: ${APPLICATION_STATUSES.join(", ")}.`,
      });
    }
    status = statusRaw as ApplicationStatus;
  }

  const q = parseOptionalScalarString(searchParams, "q", 200);
  if (q) {
    parseSearchTextWithAliases(q);
  }

  const limit = parseLimit(searchParams);
  const cursor = parseOptionalScalarString(
    searchParams,
    "cursor",
    MAX_CURSOR_LENGTH
  );

  return {
    kind: kindRaw,
    status,
    q,
    limit,
    cursor,
  };
}

export function assertUuidParam(rawId: string, fieldName = "id"): string {
  const result = jobIdParamSchema.safeParse(rawId);
  if (!result.success) {
    throw new ValidationError(
      `Identificador ${fieldName} inválido.`,
      undefined,
      { [fieldName]: "Informe um UUID válido." }
    );
  }
  return result.data;
}
