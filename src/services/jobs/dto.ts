import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  Tier1JobSourceKey,
  WorkMode,
} from "@/db/contracts";
import type { StackFacet } from "@/services/jobs/stack-tags";
import type { JobProfileMatchResult } from "@/services/match/engine";

export interface JobSalaryDto {
  min: string | null;
  max: string | null;
  currency: string;
  period: Exclude<SalaryPeriod, "unknown"> | SalaryPeriod;
}

export interface JobSourceSummaryDto {
  id: string;
  key: Tier1JobSourceKey | string;
  label: string;
}

export interface JobAttributionDto {
  label: string;
  url: string | null;
  rel: string;
}

export interface UserJobActionStateDto {
  jobId: string;
  savedAt: string | null;
  applyClickedAt: string | null;
  status: ApplicationStatus;
  statusUpdatedAt: string;
  archivedAt: string | null;
}

export interface JobSummaryMyActionDto {
  savedAt: string | null;
  applyClickedAt: string | null;
  status: ApplicationStatus;
  statusUpdatedAt: string;
  archivedAt: string | null;
}

export interface JobSummaryDto {
  id: string;
  title: string;
  company: string | null;
  descriptionText: string;
  stackTags: string[];
  contractType: ContractType;
  workMode: WorkMode;
  seniority: SeniorityLevel;
  location: string | null;
  country: string | null;
  eligibleCountries: string[];
  salary: JobSalaryDto | null;
  publishedAt: string | null;
  expiresAt: string | null;
  isActive: boolean;
  source: JobSourceSummaryDto;
  externalHost: string | null;
  externalUrl: string | null;
  attribution: JobAttributionDto[];
  myAction: JobSummaryMyActionDto | null;
}

export interface JobDetailDto extends JobSummaryDto {
  descriptionText: string;
  externalUrl: string | null;
}

export type SourceFreshnessState =
  | "fresh"
  | "stale"
  | "refreshing"
  | "unavailable"
  | "disabled";

export interface SourceFreshnessDto {
  sourceId: string;
  key: string;
  lastSuccessAt: string | null;
  expiresAt: string | null;
  state: SourceFreshnessState;
  canRequestRefresh: boolean;
}

export interface JobSearchResponseDto {
  items: JobSummaryDto[];
  stackFacets?: StackFacet[];
  nextCursor: string | null;
  hasMore: boolean;
  asOf: string;
  sourceFreshness: SourceFreshnessDto[];
}

export interface JobDetailResponseDto {
  job: JobDetailDto;
}

export interface JobMatchResponseDto {
  match: JobProfileMatchResult;
}

export interface UserJobActionsResponseDto {
  items: JobSummaryDto[];
  nextCursor: string | null;
  hasMore: boolean;
  asOf: string;
}

export interface SavedMutationResponseDto {
  action: UserJobActionStateDto;
}

export interface ApplyClickMutationResponseDto {
  action: UserJobActionStateDto;
  externalUrl: string;
  externalHost: string;
  applicationSubmitted: false;
}

export interface StatusMutationResponseDto {
  action: UserJobActionStateDto;
}

export interface DemoJobItemDto extends Omit<JobSummaryDto, "source" | "myAction" | "externalUrl" | "descriptionText"> {
  demo: true;
  source: {
    id: string;
    key: "demo";
    label: string;
  };
  externalHost: null;
  attribution: [];
  myAction: null;
}

export interface DemoJobsResponseDto {
  demo: true;
  items: DemoJobItemDto[];
  total: number;
}
