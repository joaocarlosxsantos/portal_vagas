import type {
  ContractType,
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
}

export interface SourceFetchInput {
  scopeKey: string;
  cursor: Record<string, unknown> | null;
  limit: number;
  signal: AbortSignal;
}

export interface SourceFetchResult {
  items: readonly NormalizedJobDraft[];
  nextCursor: Record<string, unknown> | null;
  hasMore: boolean;
}

export interface JobSourceAdapter {
  readonly policy: SourceCompliancePolicy;
  fetchBatch(input: SourceFetchInput): Promise<SourceFetchResult>;
}
