import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  CONTRACT_TYPES,
  LINK_REL_POLICIES,
  SALARY_PERIODS,
  SENIORITY_LEVELS,
  WORK_MODES,
  type LinkRelPolicy,
} from "@/db/contracts";
import type { AdapterType, NormalizedJobDraft } from "@/adapters/contracts";
import { getSecurityEnv } from "@/lib/env";
import { UnauthorizedError, ValidationError } from "@/lib/errors";
import { validateSafeExternalHttpsUrl } from "@/services/jobs/external-links";

export const SYNC_MAX_CONCURRENT_SOURCES = 2;
export const SYNC_MAX_ITEMS_PER_BATCH = 100;
export const SYNC_MAX_CURSOR_BYTES = 4_096;
export const SYNC_LEASE_TTL_SECONDS = 120;
export const SYNC_LEASE_RENEW_INTERVAL_SECONDS = 30;
export const SYNC_HTTP_TIMEOUT_MS = 8_000;
export const SYNC_MAX_RETRIES_PER_BATCH = 2;
export const SYNC_JSON_MAX_BYTES = 2 * 1024 * 1024;
export const SYNC_HTML_MAX_BYTES = 4 * 1024 * 1024;
export const SYNC_MAX_DESCRIPTION_CHARS = 100_000;
export const SYNC_GLOBAL_BUDGET_MS = 45_000;
export const SYNC_USER_REFRESH_COOLDOWN_SECONDS = 60;
export const SYNC_BREAKER_THRESHOLD_RUNS = 3;
export const SYNC_BREAKER_BASE_OPEN_SECONDS = 30 * 60;
export const SYNC_BREAKER_MAX_OPEN_SECONDS = 24 * 60 * 60;
export const SYNC_CLEANUP_RETENTION_DAYS = 30;
export const SYNC_CLEANUP_BUCKET_GRACE_HOURS = 24;

export const SYNC_SAME_SOURCE_MIN_INTERVAL_MS: Record<AdapterType, number> = {
  http_json: 2_000,
  github_issues: 2_000,
  http_html: 3_000,
};

export const strictEmptyRefreshBodySchema = z.object({}).strict();

export type SourceRefreshReason =
  | "queued"
  | "already_queued"
  | "fresh"
  | "breaker_open";

export interface SourceRefreshResponseDto {
  sourceId: string;
  queued: boolean;
  runId: string | null;
  reason: SourceRefreshReason;
  nextEligibleAt: string | null;
}

export interface CronSyncResponseDto {
  enabled: boolean;
  processed: number;
  recoveredLeases?: number;
  enqueuedRuns?: number;
  batchesExecuted?: number;
  deferredRuns?: number;
  failedRuns?: number;
  leaseConflicts?: number;
  cleanup?: {
    deletedReceipts: number;
    deletedRuns: number;
    deletedBuckets: number;
  } | null;
}

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "msclkid",
  "dclid",
  "gbraid",
  "wbraid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "igshid",
  "yclid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "trk",
  "trkinfo",
  "si",
]);

function isTrackingParam(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return lower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lower);
}

/**
 * Normaliza URL canônica HTTPS pública preservando parâmetros funcionais (ex.: gh_jid),
 * removendo fragmentos, porta padrão e parâmetros conhecidos de rastreamento.
 */
export function normalizeCanonicalJobUrl(rawUrl: string): string | null {
  const validated = validateSafeExternalHttpsUrl(rawUrl);
  if (!validated) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(validated);
  } catch {
    return null;
  }

  parsed.protocol = "https:";
  parsed.hostname = parsed.hostname.toLowerCase();
  parsed.port = "";
  parsed.hash = "";

  const retainedEntries: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      retainedEntries.push([key, value]);
    }
  }

  retainedEntries.sort((a, b) => {
    const keyCmp = a[0].localeCompare(b[0]);
    return keyCmp !== 0 ? keyCmp : a[1].localeCompare(b[1]);
  });

  parsed.search = "";
  for (const [key, value] of retainedEntries) {
    parsed.searchParams.append(key, value);
  }

  const normalized = parsed.toString();
  return normalized.length <= 2048 ? normalized : null;
}

export function getPayloadMaxBytesForAdapter(adapterType: AdapterType): number {
  return adapterType === "http_html"
    ? SYNC_HTML_MAX_BYTES
    : SYNC_JSON_MAX_BYTES;
}

export function assertPayloadWithinLimit(
  byteLength: number,
  adapterType: AdapterType
): void {
  const limit = getPayloadMaxBytesForAdapter(adapterType);
  if (!Number.isFinite(byteLength) || byteLength < 0 || byteLength > limit) {
    throw new ValidationError(
      `Payload upstream excedeu o limite máximo permitido (${limit} bytes).`
    );
  }
}

export function parseCronSyncQuery(searchParams: URLSearchParams): void {
  const keys = Array.from(searchParams.keys());
  if (keys.length > 0) {
    throw new ValidationError(
      "Parâmetros de query não são permitidos neste endpoint.",
      undefined,
      { query: "Parâmetros inesperados na requisição." }
    );
  }
}

function sha256Buffer(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

export function assertAuthorizedCronRequest(
  request: Request,
  env: NodeJS.ProcessEnv = process.env
): void {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new UnauthorizedError("Credencial Bearer de cron ausente.");
  }

  const suppliedSecret = authHeader.slice("Bearer ".length).trim();
  if (!suppliedSecret) {
    throw new UnauthorizedError("Credencial Bearer de cron inválida.");
  }

  const expectedSecret = getSecurityEnv(env).CRON_SECRET;
  const suppliedDigest = sha256Buffer(suppliedSecret);
  const expectedDigest = sha256Buffer(expectedSecret);

  if (!timingSafeEqual(suppliedDigest, expectedDigest)) {
    throw new UnauthorizedError("Credencial Bearer de cron inválida.");
  }
}

const decimalMoneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,12}(?:\.\d{1,2})?$/)
  .nullable();

const normalizedDraftSchema = z.object({
  externalId: z.string().trim().min(1).max(512),
  canonicalUrl: z.string().trim().min(1).max(2048),
  title: z.string().trim().min(1).max(300),
  company: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v.length > 0 ? v : null))
    .nullable(),
  descriptionText: z.string().max(SYNC_MAX_DESCRIPTION_CHARS),
  stackTags: z
    .array(z.string().trim().min(1).max(64))
    .max(50)
    .transform((tags) => Array.from(new Set(tags.map((t) => t.toLowerCase())))),
  contractType: z.enum(CONTRACT_TYPES),
  workMode: z.enum(WORK_MODES),
  seniority: z.enum(SENIORITY_LEVELS),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .nullable(),
  location: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v.length > 0 ? v : null))
    .nullable(),
  eligibleCountries: z
    .array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/))
    .max(100)
    .transform((codes) => Array.from(new Set(codes))),
  salaryMin: decimalMoneySchema,
  salaryMax: decimalMoneySchema,
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  salaryPeriod: z.enum(SALARY_PERIODS),
  publishedAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
  contentHash: z.string().trim().max(128).optional(),
  applicationUrl: z.string().trim().max(2048).nullable().optional(),
  attributionText: z.string().trim().max(120).nullable().optional(),
  attributionUrl: z.string().trim().max(2048).nullable().optional(),
  linkRelPolicy: z.enum(LINK_REL_POLICIES).optional(),
  isClosed: z.boolean().optional(),
  extractionEvidence: z.record(z.string(), z.unknown()).optional(),
}).superRefine((draft, context) => {
  const rejectNul = (value: unknown, path: (string | number)[]) => {
    if (typeof value === "string" && value.includes("\u0000")) {
      context.addIssue({ code: "custom", path, message: "NUL is not allowed in normalized drafts." });
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => rejectNul(item, [...path, index]));
    } else if (value && typeof value === "object" && !(value instanceof Date)) {
      for (const [key, item] of Object.entries(value)) rejectNul(item, [...path, key]);
    }
  };
  rejectNul(draft, []);
});

export interface ValidatedSyncDraft {
  externalId: string;
  canonicalUrl: string;
  title: string;
  company: string | null;
  descriptionText: string;
  stackTags: string[];
  contractType: (typeof CONTRACT_TYPES)[number];
  workMode: (typeof WORK_MODES)[number];
  seniority: (typeof SENIORITY_LEVELS)[number];
  country: string | null;
  location: string | null;
  eligibleCountries: string[];
  salaryMin: string | null;
  salaryMax: string | null;
  currency: string | null;
  salaryPeriod: (typeof SALARY_PERIODS)[number];
  publishedAt: Date | null;
  expiresAt: Date | null;
  contentHash: string;
  applicationUrl: string | null;
  attributionText: string | null;
  attributionUrl: string | null;
  linkRelPolicy: LinkRelPolicy;
  isClosed: boolean;
  extractionEvidence: Record<string, unknown>;
}

export function computeNormalizedDraftHash(draft: {
  canonicalUrl: string;
  title: string;
  company: string | null;
  descriptionText: string;
  stackTags: readonly string[];
  contractType: string;
  workMode: string;
  seniority: string;
  country: string | null;
  location: string | null;
  salaryMin: string | null;
  salaryMax: string | null;
  currency: string | null;
  salaryPeriod: string;
  publishedAt: Date | null;
  expiresAt: Date | null;
  isClosed: boolean;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        canonicalUrl: draft.canonicalUrl,
        title: draft.title,
        company: draft.company,
        descriptionText: draft.descriptionText,
        stackTags: draft.stackTags,
        contractType: draft.contractType,
        workMode: draft.workMode,
        seniority: draft.seniority,
        country: draft.country,
        location: draft.location,
        salaryMin: draft.salaryMin,
        salaryMax: draft.salaryMax,
        currency: draft.currency,
        salaryPeriod: draft.salaryPeriod,
        publishedAt: draft.publishedAt ? draft.publishedAt.toISOString() : null,
        expiresAt: draft.expiresAt ? draft.expiresAt.toISOString() : null,
        isClosed: draft.isClosed,
      }),
      "utf8"
    )
    .digest("hex");
}

export function sanitizeNormalizedJobDraft(
  raw: NormalizedJobDraft
):
  | { valid: true; draft: ValidatedSyncDraft }
  | { valid: false; reason: string } {
  const parsed = normalizedDraftSchema.safeParse(raw);
  if (!parsed.success) {
    return { valid: false, reason: "invalid_schema" };
  }

  const data = parsed.data;
  const canonicalUrl = normalizeCanonicalJobUrl(data.canonicalUrl);
  if (!canonicalUrl) {
    return { valid: false, reason: "invalid_canonical_url" };
  }

  if (
    data.publishedAt !== null &&
    Number.isNaN(data.publishedAt.getTime())
  ) {
    return { valid: false, reason: "invalid_published_at" };
  }

  if (data.expiresAt !== null && Number.isNaN(data.expiresAt.getTime())) {
    return { valid: false, reason: "invalid_expires_at" };
  }

  let salaryMin = data.salaryMin;
  let salaryMax = data.salaryMax;
  let currency = data.currency;
  let salaryPeriod = data.salaryPeriod;

  if (salaryMin !== null && salaryMax !== null) {
    if (Number.parseFloat(salaryMin) > Number.parseFloat(salaryMax)) {
      return { valid: false, reason: "invalid_salary_range" };
    }
  }

  // Schema DB exige currency ISO-3 + period != unknown quando há valores salariais
  if ((salaryMin !== null || salaryMax !== null) && (!currency || salaryPeriod === "unknown")) {
    salaryMin = null;
    salaryMax = null;
    currency = null;
    salaryPeriod = "unknown";
  }
  if (salaryMin === null && salaryMax === null) {
    currency = null;
    salaryPeriod = "unknown";
  }

  let applicationUrl: string | null = canonicalUrl;
  if (data.applicationUrl !== undefined) {
    if (data.applicationUrl === null) {
      applicationUrl = null;
    } else {
      const safeApp = validateSafeExternalHttpsUrl(data.applicationUrl);
      if (!safeApp) {
        return { valid: false, reason: "invalid_application_url" };
      }
      applicationUrl = safeApp;
    }
  }

  let attributionUrl: string | null = null;
  if (data.attributionUrl !== undefined && data.attributionUrl !== null) {
    const safeAttr = validateSafeExternalHttpsUrl(data.attributionUrl);
    if (!safeAttr) {
      return { valid: false, reason: "invalid_attribution_url" };
    }
    attributionUrl = safeAttr;
  }

  const normalizedCore = {
    canonicalUrl,
    title: data.title,
    company: data.company,
    descriptionText: data.descriptionText,
    stackTags: data.stackTags,
    contractType: data.contractType,
    workMode: data.workMode,
    seniority: data.seniority,
    country: data.country,
    location: data.location,
    salaryMin,
    salaryMax,
    currency,
    salaryPeriod,
    publishedAt: data.publishedAt,
    expiresAt: data.expiresAt,
    isClosed: Boolean(data.isClosed),
  };

  const contentHash =
    data.contentHash && /^[0-9a-f]{64}$/i.test(data.contentHash)
      ? data.contentHash.toLowerCase()
      : computeNormalizedDraftHash(normalizedCore);

  return {
    valid: true,
    draft: {
      externalId: data.externalId,
      ...normalizedCore,
      eligibleCountries: data.eligibleCountries,
      contentHash,
      applicationUrl,
      attributionText: data.attributionText ?? null,
      attributionUrl,
      linkRelPolicy: data.linkRelPolicy ?? "noopener_noreferrer",
      extractionEvidence: data.extractionEvidence ?? {},
    },
  };
}

export type SourceFetchContractValidation =
  | {
      ok: true;
      items: readonly NormalizedJobDraft[];
      hasMore: boolean;
      nextCursor: Record<string, unknown> | null;
      scopeAuthoritative: boolean;
      rejectedCount: number;
      rejectionReasons: Readonly<Record<string, number>>;
    }
  | {
      ok: false;
      category: "oversize" | "malformed";
      errorCode: "payload_oversize" | "malformed_contract";
      message: string;
    };

function isPlainJsonRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Valida estritamente o contrato `SourceFetchResult` antes de qualquer mutação:
 * rejeita payloads acima de 100 itens como `oversize` (sem truncar) e rejeita
 * combinações inconsistentes ou não serializáveis de `hasMore`/`nextCursor`.
 */
export function validateSourceFetchResult(
  raw: unknown
): SourceFetchContractValidation {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
      message: "Contrato SourceFetchResult ausente ou inválido.",
    };
  }

  const candidate = raw as Record<string, unknown>;
  const rejectedCount = candidate.rejectedCount ?? 0;
  if (typeof rejectedCount !== "number" || !Number.isSafeInteger(rejectedCount) || rejectedCount < 0 || rejectedCount > SYNC_MAX_ITEMS_PER_BATCH) {
    return { ok: false, category: "malformed", errorCode: "malformed_contract", message: "Contagem de rejeições inválida." };
  }
  if (!Array.isArray(candidate.items) || typeof candidate.hasMore !== "boolean") {
    return {
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
      message: "Campos obrigatórios items/hasMore ausentes ou inválidos.",
    };
  }

  if (candidate.items.length + rejectedCount > SYNC_MAX_ITEMS_PER_BATCH) {
    return {
      ok: false,
      category: "oversize",
      errorCode: "payload_oversize",
      message: `Lote excedeu o limite máximo de ${SYNC_MAX_ITEMS_PER_BATCH} itens por página.`,
    };
  }

  const rawReasons = candidate.rejectionReasons;
  const rejectionReasons: Record<string, number> = {};
  if (rawReasons !== undefined) {
    if (!isPlainJsonRecord(rawReasons)) {
      return { ok: false, category: "malformed", errorCode: "malformed_contract", message: "Motivos agregados de rejeiÃ§Ã£o invÃ¡lidos." };
    }
    for (const [code, count] of Object.entries(rawReasons)) {
      if (!/^(schema|normalization)_[a-z0-9_]{1,56}$/.test(code) || !Number.isSafeInteger(count) || (count as number) < 1) {
        return { ok: false, category: "malformed", errorCode: "malformed_contract", message: "Motivos agregados de rejeiÃ§Ã£o invÃ¡lidos." };
      }
      rejectionReasons[code] = count as number;
    }
    if (Object.values(rejectionReasons).reduce((sum, count) => sum + count, 0) !== rejectedCount) {
      return { ok: false, category: "malformed", errorCode: "malformed_contract", message: "Contagem de motivos de rejeiÃ§Ã£o inconsistente." };
    }
  } else if (rejectedCount > 0) {
    rejectionReasons.unspecified = rejectedCount;
  }

  if (
    candidate.scopeAuthoritative !== undefined &&
    typeof candidate.scopeAuthoritative !== "boolean"
  ) {
    return {
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
      message: "Campo scopeAuthoritative deve ser booleano quando informado.",
    };
  }

  let validatedCursor: Record<string, unknown> | null = null;

  if (candidate.hasMore) {
    if (!isPlainJsonRecord(candidate.nextCursor)) {
      return {
        ok: false,
        category: "malformed",
        errorCode: "malformed_contract",
        message: "hasMore=true exige nextCursor objeto serializável não nulo.",
      };
    }

    let serialized: string;
    let roundTripped: unknown;
    try {
      serialized = JSON.stringify(candidate.nextCursor);
      roundTripped = JSON.parse(serialized);
    } catch {
      return {
        ok: false,
        category: "malformed",
        errorCode: "malformed_contract",
        message: "nextCursor não é serializável em JSON.",
      };
    }

    if (
      !serialized ||
      Buffer.byteLength(serialized, "utf8") > SYNC_MAX_CURSOR_BYTES ||
      !isPlainJsonRecord(roundTripped) ||
      Object.keys(roundTripped).length === 0
    ) {
      return {
        ok: false,
        category: "malformed",
        errorCode: "malformed_contract",
        message: "nextCursor vazio ou acima do limite permitido.",
      };
    }

    validatedCursor = roundTripped;
  } else if (
    candidate.nextCursor !== null &&
    candidate.nextCursor !== undefined
  ) {
    return {
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
      message: "hasMore=false não deve retornar nextCursor preenchido.",
    };
  }

  return {
    ok: true,
    items: candidate.items as readonly NormalizedJobDraft[],
    hasMore: candidate.hasMore,
    nextCursor: validatedCursor,
    scopeAuthoritative: Boolean(candidate.scopeAuthoritative),
    rejectedCount,
    rejectionReasons,
  };
}

export type PreparedBatchForCommit =
  | {
      ok: false;
      category: "oversize" | "malformed";
      errorCode: "payload_oversize" | "malformed_contract";
      message: string;
    }
  | {
      ok: true;
      fetchedCount: number;
      batchRejectedCount: number;
      rejectionReasons: Readonly<Record<string, number>>;
      totalRejectedCount: number;
      drafts: ValidatedSyncDraft[];
      hasMore: boolean;
      nextCursor: Record<string, unknown> | null;
      scopeAuthoritative: boolean;
      terminalRunState: "queued" | "partial" | "succeeded";
    };

/**
 * Executa validação do contrato SourceFetchResult + validação por item e aplica
 * a regra de completude usando o `rejected_count` acumulado de toda a rodada.
 */
export function prepareValidatedBatchForCommit(
  rawFetchResult: unknown,
  priorRejectedCount: number
): PreparedBatchForCommit {
  const contract = validateSourceFetchResult(rawFetchResult);
  if (!contract.ok) {
    return contract;
  }

  const validDrafts: ValidatedSyncDraft[] = [];
  let batchRejectedCount = contract.rejectedCount;
  const rejectionReasons = { ...contract.rejectionReasons };

  for (const rawDraft of contract.items) {
    const checked = sanitizeNormalizedJobDraft(rawDraft);
    if (checked.valid) {
      validDrafts.push(checked.draft);
    } else {
      batchRejectedCount += 1;
      rejectionReasons.normalized_draft_invalid = (rejectionReasons.normalized_draft_invalid ?? 0) + 1;
    }
  }

  const safePriorRejected = Math.max(0, Math.floor(priorRejectedCount));
  const totalRejectedCount = safePriorRejected + batchRejectedCount;
  const effectiveScopeAuthoritative =
    !contract.hasMore && contract.scopeAuthoritative && totalRejectedCount === 0;
  const terminalRunState: "queued" | "partial" | "succeeded" = contract.hasMore
    ? "queued"
    : totalRejectedCount > 0
      ? "partial"
      : "succeeded";

  return {
    ok: true,
    fetchedCount: contract.items.length + contract.rejectedCount,
    batchRejectedCount,
      rejectionReasons,
    totalRejectedCount,
    drafts: validDrafts,
    hasMore: contract.hasMore,
    nextCursor: contract.nextCursor,
    scopeAuthoritative: effectiveScopeAuthoritative,
    terminalRunState,
  };
}
