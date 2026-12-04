import type {
  ContractType,
  LinkRelPolicy,
  SalaryPeriod,
  SeniorityLevel,
  Tier1JobSourceKey,
  WorkMode,
} from "../db/contracts";

export const ADAPTER_TYPES = [
  "http_json",
  "http_html",
  "github_issues",
] as const;
export type AdapterType = (typeof ADAPTER_TYPES)[number];

export interface SourceCompliancePolicy {
  readonly key: Tier1JobSourceKey;
  readonly adapterType: AdapterType;
  readonly trustedHosts: readonly string[];
  readonly ttlSeconds: number;
  readonly attributionRequired: boolean;
  readonly slowIngestOnly: boolean;
}

export interface NormalizedJobDraft {
  externalId: string;
  canonicalUrl: string;
  sourceJobUrl?: string;
  title: string;
  company: string | null;
  descriptionText: string;
  stackTags: readonly string[];
  contractType: ContractType;
  workMode: WorkMode;
  seniority: SeniorityLevel;
  country: string | null;
  location: string | null;
  eligibleCountries: readonly string[];
  salaryMin: string | null;
  salaryMax: string | null;
  currency: string | null;
  salaryPeriod: SalaryPeriod;
  publishedAt: Date | null;
  expiresAt: Date | null;
  contentHash: string;
  applicationUrl?: string | null;
  attributionText?: string | null;
  attributionUrl?: string | null;
  linkRelPolicy?: LinkRelPolicy;
  isClosed?: boolean;
  extractionEvidence?: Record<string, unknown>;
}

export interface SourceFetchInput {
  scopeKey: string;
  cursor: Record<string, unknown> | null;
  limit: number;
  signal: AbortSignal;
}

export interface SourceFetchResult {
  items: readonly NormalizedJobDraft[];
  /** Upstream records rejected before normalization; never silently dropped. */
  rejectedCount?: number;
  /** Aggregated safe reason codes; never contains source records or field values. */
  rejectionReasons?: Readonly<Record<string, number>>;
  nextCursor: Record<string, unknown> | null;
  hasMore: boolean;
  /** True apenas quando o adaptador concluiu varredura completa do escopo autorizado. */
  scopeAuthoritative?: boolean;
}

export interface JobSourceAdapter {
  readonly policy: SourceCompliancePolicy;
  fetchBatch(input: SourceFetchInput): Promise<SourceFetchResult>;
}
