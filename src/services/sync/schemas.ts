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
