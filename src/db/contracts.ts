export const CONTRACT_TYPES = [
  "pj",
  "clt",
  "freelance",
  "other",
  "unknown",
] as const;
export type ContractType = (typeof CONTRACT_TYPES)[number];

export const WORK_MODES = [
  "remote",
  "hybrid",
  "onsite",
  "unknown",
] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const SENIORITY_LEVELS = [
  "intern",
  "trainee",
  "junior",
  "mid",
  "senior",
  "lead",
  "unknown",
] as const;
export type SeniorityLevel = (typeof SENIORITY_LEVELS)[number];

export const SALARY_PERIODS = ["hour", "month", "year", "unknown"] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

export const APPLICATION_STATUSES = [
  "none",
  "opened",
  "applied",
  "interview",
  "offer",
  "rejected",
  "withdrawn",
  "archived",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const TIER1_JOB_SOURCE_KEYS = [
  "gupy",
  "jobgether",
  "freehire",
  "github-issues-br",
  "inhire",
  "remoteok",
  "himalayas",
  "jobicy",
  "greenhouse",
  "lever",
  "ashby",
  "geekhunter",
  "programathor",
] as const;
export type Tier1JobSourceKey = (typeof TIER1_JOB_SOURCE_KEYS)[number];

export const LINK_REL_POLICIES = [
  "noopener_noreferrer",
  "noopener_noreferrer_nofollow",
] as const;
export type LinkRelPolicy = (typeof LINK_REL_POLICIES)[number];

export interface DatabaseTargetIdentity {
  host: string;
  port: number;
  database: string;
  username: string;
}

export interface AuthenticatedSessionContext {
  userId: string;
  sessionId: string;
  expiresAt: Date;
}

export interface AuthenticatedSessionUser {
  id: string;
  name: string;
  email: string;
}

export interface VerifiedSessionContext extends AuthenticatedSessionContext {
  readonly user: AuthenticatedSessionUser;
  readonly lastSeenAt: Date;
  readonly tokenHash: string;
}
