import { vi } from "vitest";
import type { SourceFetchInput } from "@/adapters/contracts";

export function input(overrides: Partial<SourceFetchInput> = {}): SourceFetchInput {
  return { scopeKey: "default", cursor: null, limit: 100, signal: new AbortController().signal, ...overrides };
}
export function mockJson(value: unknown) {
  const mock = vi.fn().mockImplementation(async () => Response.json(value));
  vi.stubGlobal("fetch", mock);
  return mock;
}
