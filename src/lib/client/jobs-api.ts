import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import type {
  ApplyClickMutationResponseDto,
  DemoJobsResponseDto,
  JobDetailResponseDto,
  JobMatchResponseDto,
  JobSearchResponseDto,
  SavedMutationResponseDto,
  StatusMutationResponseDto,
  UserJobActionsResponseDto,
} from "@/services/jobs/dto";
import {
  authApiClient,
  type AuthApiError,
  type AuthApiResult,
} from "@/lib/client/auth-api";

export type { AuthApiError, AuthApiResult };

export interface ClientJobsSearchParams {
  q?: string;
  stack?: string[];
  contract?: ContractType[];
  workMode?: WorkMode[];
  seniority?: SeniorityLevel[];
  source?: string[];
  country?: string;
  location?: string;
  salaryMin?: string;
  salaryMax?: string;
  currency?: string;
  salaryPeriod?: Exclude<SalaryPeriod, "unknown">;
  hasSalary?: boolean;
  postedAfter?: string;
  hideApplied?: boolean;
  sort?: "newest" | "relevance" | "salary_desc";
  limit?: number;
  cursor?: string | null;
}

export interface ClientDemoJobsParams {
  q?: string;
  stack?: string[];
  workMode?: WorkMode;
}

export interface ClientJobActionsParams {
  kind?: "all" | "saved" | "opened";
  status?: ApplicationStatus | "";
  q?: string;
  limit?: number;
  cursor?: string | null;
}

export function buildDemoJobsQueryString(params: ClientDemoJobsParams): string {
  const sp = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) {
    sp.set("q", params.q.trim());
  }
  for (const tag of params.stack ?? []) {
    if (tag.trim().length > 0) {
      sp.append("stack", tag.trim());
    }
  }
  if (params.workMode) {
    sp.set("work_mode", params.workMode);
  }
  return sp.toString();
}

export function buildJobsSearchQueryString(
  params: ClientJobsSearchParams
): string {
  const sp = new URLSearchParams();

  if (params.q && params.q.trim().length > 0) {
    sp.set("q", params.q.trim());
  }
  for (const tag of params.stack ?? []) {
    if (tag.trim()) sp.append("stack", tag.trim());
  }
  for (const contract of params.contract ?? []) {
    sp.append("contract", contract);
  }
  for (const wm of params.workMode ?? []) {
    sp.append("work_mode", wm);
  }
  for (const sen of params.seniority ?? []) {
    sp.append("seniority", sen);
  }
  for (const src of params.source ?? []) {
    if (src.trim()) sp.append("source", src.trim());
  }
  if (params.country && params.country.trim().length === 2) {
    sp.set("country", params.country.trim().toUpperCase());
  }
  if (params.location && params.location.trim().length > 0) {
    sp.set("location", params.location.trim());
  }
  if (params.salaryMin && params.salaryMin.trim().length > 0) {
    sp.set("salary_min", params.salaryMin.trim());
  }
  if (params.salaryMax && params.salaryMax.trim().length > 0) {
    sp.set("salary_max", params.salaryMax.trim());
  }
  if (params.currency && params.currency.trim().length === 3) {
    sp.set("currency", params.currency.trim().toUpperCase());
  }
  if (params.salaryPeriod) {
    sp.set("salary_period", params.salaryPeriod);
  }
  if (params.hasSalary === true) {
    sp.set("has_salary", "true");
  } else if (params.hasSalary === false) {
    sp.set("has_salary", "false");
  }
  if (params.postedAfter) {
    sp.set("posted_after", params.postedAfter);
  }
  if (params.hideApplied) {
    sp.set("hide_applied", "true");
  }
  if (params.sort) {
    sp.set("sort", params.sort);
  }
  if (params.limit) {
    sp.set("limit", String(params.limit));
  }
  if (params.cursor) {
    sp.set("cursor", params.cursor);
  }

  return sp.toString();
}

export function buildJobActionsQueryString(
  params: ClientJobActionsParams
): string {
  const sp = new URLSearchParams();
  if (params.kind && params.kind !== "all") {
    sp.set("kind", params.kind);
  }
  if (params.status) {
    sp.set("status", params.status);
  }
  if (params.q && params.q.trim().length > 0) {
    sp.set("q", params.q.trim());
  }
  if (params.limit) {
    sp.set("limit", String(params.limit));
  }
  if (params.cursor) {
    sp.set("cursor", params.cursor);
  }
  return sp.toString();
}

export function createJobsApiClient(client = authApiClient) {
  return {
    fetchDemoJobs(
      params: ClientDemoJobsParams = {}
    ): Promise<AuthApiResult<DemoJobsResponseDto>> {
      const qs = buildDemoJobsQueryString(params);
      const url = qs ? `/api/v1/demo/jobs?${qs}` : "/api/v1/demo/jobs";
      return client.getJson<DemoJobsResponseDto>(url);
    },

    searchJobs(
      params: ClientJobsSearchParams = {}
    ): Promise<AuthApiResult<JobSearchResponseDto>> {
      const qs = buildJobsSearchQueryString(params);
      const url = qs ? `/api/v1/jobs?${qs}` : "/api/v1/jobs";
      return client.getJson<JobSearchResponseDto>(url);
    },

    getJobDetail(jobId: string): Promise<AuthApiResult<JobDetailResponseDto>> {
      return client.getJson<JobDetailResponseDto>(
        `/api/v1/jobs/${encodeURIComponent(jobId)}`
      );
    },

    getJobMatch(jobId: string): Promise<AuthApiResult<JobMatchResponseDto>> {
      return client.getJson<JobMatchResponseDto>(
        `/api/v1/me/jobs/${encodeURIComponent(jobId)}/match`
      );
    },

    listJobActions(
      params: ClientJobActionsParams = {}
    ): Promise<AuthApiResult<UserJobActionsResponseDto>> {
      const qs = buildJobActionsQueryString(params);
      const url = qs
        ? `/api/v1/me/job-actions?${qs}`
        : "/api/v1/me/job-actions";
      return client.getJson<UserJobActionsResponseDto>(url);
    },

    setJobSaved(
      jobId: string,
      saved: boolean
    ): Promise<AuthApiResult<SavedMutationResponseDto>> {
      return client.mutateWithCsrf<SavedMutationResponseDto>(
        "PUT",
        `/api/v1/me/jobs/${encodeURIComponent(jobId)}/saved`,
        { saved }
      );
    },

    recordApplyClick(
      jobId: string
    ): Promise<AuthApiResult<ApplyClickMutationResponseDto>> {
      return client.mutateWithCsrf<ApplyClickMutationResponseDto>(
        "POST",
        `/api/v1/me/jobs/${encodeURIComponent(jobId)}/apply-click`,
        {}
      );
    },

    updateJobStatus(
      jobId: string,
      status: ApplicationStatus
    ): Promise<AuthApiResult<StatusMutationResponseDto>> {
      return client.mutateWithCsrf<StatusMutationResponseDto>(
        "PATCH",
        `/api/v1/me/jobs/${encodeURIComponent(jobId)}/status`,
        { status }
      );
    },
  };
}

export const jobsApiClient = createJobsApiClient();
