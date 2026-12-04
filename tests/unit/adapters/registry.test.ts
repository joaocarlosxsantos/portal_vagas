import { it, expect } from "vitest";
import { TIER1_JOB_SOURCE_KEYS } from "@/db/contracts";
import { PRODUCTION_ADAPTER_REGISTRY, isTier1SourceKey, ADAPTER_IMPLEMENTATION_STATUS } from "@/adapters/registry";

it("admits exactly the 13 Tier 1 keys and exposes only implemented adapters", () => {
  expect(Object.keys(ADAPTER_IMPLEMENTATION_STATUS)).toEqual([...TIER1_JOB_SOURCE_KEYS]);
  for (const key of TIER1_JOB_SOURCE_KEYS) {
    expect(isTier1SourceKey(key)).toBe(true);
    expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter(key)?.policy.key ?? null).toBe(["gupy", "jobgether", "freehire", "github-issues-br", "remoteok", "himalayas", "jobicy", "programathor"].includes(key) ? key : null);
  }
  for (const key of ["linkedin", "vagas", "remotive", "constructor", "__proto__", "Gupy", "gupy.io"]) {
    expect(isTier1SourceKey(key)).toBe(false); expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter(key)).toBeNull();
  }
});
