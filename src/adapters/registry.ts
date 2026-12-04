import "server-only";
import { TIER1_JOB_SOURCE_KEYS, type Tier1JobSourceKey } from "@/db/contracts";
import type { JobSourceAdapter } from "./contracts";
import { gupyAdapter } from "./gupy";
import { jobgetherAdapter } from "./jobgether";
import { freehireAdapter } from "./freehire";
import { githubIssuesBrAdapter } from "./github-issues-br";
import { remoteokAdapter } from "./remoteok";
import { himalayasAdapter } from "./himalayas";
import { jobicyAdapter } from "./jobicy";
import { programathorAdapter } from "./programathor";

export interface SyncAdapterRegistry {
  getAdapter(key: string): JobSourceAdapter | null;
}

const adapters: Readonly<Partial<Record<Tier1JobSourceKey, JobSourceAdapter>>> = Object.freeze({ gupy: gupyAdapter, jobgether: jobgetherAdapter, freehire: freehireAdapter, "github-issues-br": githubIssuesBrAdapter, remoteok: remoteokAdapter, himalayas: himalayasAdapter, jobicy: jobicyAdapter, programathor: programathorAdapter });
export function isTier1SourceKey(key: string): key is Tier1JobSourceKey {
  return (TIER1_JOB_SOURCE_KEYS as readonly string[]).includes(key);
}

export const ADAPTER_IMPLEMENTATION_STATUS = Object.freeze(Object.fromEntries(
  TIER1_JOB_SOURCE_KEYS.map((key) => [key, Object.hasOwn(adapters, key) ? "implemented" : "pending_pr08b_to_pr08e"])
));

export const PRODUCTION_ADAPTER_REGISTRY: SyncAdapterRegistry = {
  getAdapter(key) {
    return isTier1SourceKey(key) && Object.hasOwn(adapters, key) ? adapters[key] ?? null : null;
  },
};
