import "server-only";
import type { LinkHosts } from "./urls";
import { SyncAdapterError } from "@/services/sync/retry";

export const IMPLEMENTED_SOURCE_KEYS = ["gupy", "jobgether", "freehire", "github-issues-br", "remoteok", "himalayas", "jobicy", "programathor"] as const;
export type ImplementedSourceKey = (typeof IMPLEMENTED_SOURCE_KEYS)[number];

export const GITHUB_ISSUE_REPOSITORIES = Object.freeze([
  Object.freeze({ owner: "backend-br", repo: "vagas" }),
  Object.freeze({ owner: "dotnetdevbr", repo: "vagas" }),
  Object.freeze({ owner: "frontendbr", repo: "vagas" }),
] as const);

// Trusted server catalog. DB/source config and user queries cannot extend it.
export const SOURCE_CATALOG = Object.freeze({
  gupy: Object.freeze({
    endpoint: "https://portal.gupy.io/api/job-search/jobs",
    queryKeys: ["jobName", "limit", "offset"] as readonly string[],
    links: { exact: ["portal.gupy.io"], subdomains: ["gupy.io"] } as LinkHosts,
    label: "Gupy", allowRedirect: false,
  }),
  jobgether: Object.freeze({
    endpoint: "https://jobgether.com/api/v1/jobs",
    queryKeys: ["keyword", "locations", "sort", "limit", "page"] as readonly string[],
    links: { exact: ["jobgether.com", "www.jobgether.com"] } as LinkHosts,
    label: "Jobgether", allowRedirect: false,
  }),
  freehire: Object.freeze({
    endpoint: "https://freehire.me/api/v1/agent/jobs/search",
    queryKeys: ["q", "limit", "offset", "semantic_ratio", "include_description", "description_format"] as readonly string[],
    links: { exact: ["freehire.me", "www.freehire.me"] } as LinkHosts,
    label: "Freehire", allowRedirect: false,
  }),
  "github-issues-br": Object.freeze({
    endpoint: "https://api.github.com/repos",
    queryKeys: ["state", "sort", "direction", "per_page", "page"] as readonly string[],
    links: { exact: ["github.com"] } as LinkHosts,
    label: "GitHub Issues BR", allowRedirect: false,
  }),
  remoteok: Object.freeze({
    endpoint: "https://remoteok.com/api",
    queryKeys: [] as readonly string[],
    links: { exact: ["remoteok.com", "www.remoteok.com"] } as LinkHosts,
    label: "Remote OK", allowRedirect: false,
  }),
  himalayas: Object.freeze({
    endpoint: "https://himalayas.app/jobs/api",
    queryKeys: ["limit", "cursor"] as readonly string[],
    links: { exact: ["himalayas.app", "www.himalayas.app"] } as LinkHosts,
    label: "Himalayas", allowRedirect: false,
  }),
  jobicy: Object.freeze({
    endpoint: "https://jobicy.com/api/jobs",
    queryKeys: ["count", "tag", "geo", "industry", "cursor"] as readonly string[],
    links: { exact: ["jobicy.com", "www.jobicy.com"] } as LinkHosts,
    label: "Jobicy", allowRedirect: false,
  }),
  programathor: Object.freeze({
    endpoint: "https://programathor.com.br/jobs-city/remoto",
    queryKeys: ["page"] as readonly string[],
    links: { exact: ["programathor.com.br"] } as LinkHosts,
    label: "ProgramaThor", allowRedirect: false,
  }),
});

const SCOPES = Object.freeze({
  default: Object.freeze({ keyword: "developer", region: "brazil" }),
  "developers-anywhere": Object.freeze({ keyword: "developer", region: "anywhere" }),
});

export function getScope(key: string): { keyword: string; region: string } {
  if (!Object.hasOwn(SCOPES, key)) throw new SyncAdapterError({ category: "client_config", errorCode: "unknown_scope", message: "Escopo fora do catálogo confiável." });
  return SCOPES[key as keyof typeof SCOPES];
}

const FREEHIRE_SCOPES = Object.freeze({
  default: Object.freeze({ query: "software engineer", maxItems: 1000 }),
  "developers-anywhere": Object.freeze({ query: "software engineer", maxItems: 1000 }),
  "freehire-backend": Object.freeze({ query: "backend", maxItems: 1000 }),
  "freehire-software-engineer": Object.freeze({ query: "software engineer", maxItems: 1000 }),
  "freehire-dotnet": Object.freeze({ query: ".NET", maxItems: 1000 }),
  "freehire-typescript": Object.freeze({ query: "TypeScript", maxItems: 1000 }),
});

export function getFreehireScope(key: string): { query: string; maxItems: number } {
  if (!Object.hasOwn(FREEHIRE_SCOPES, key)) throw new SyncAdapterError({ category: "client_config", errorCode: "unknown_scope", message: "Escopo fora do catálogo confiável." });
  return FREEHIRE_SCOPES[key as keyof typeof FREEHIRE_SCOPES];
}
