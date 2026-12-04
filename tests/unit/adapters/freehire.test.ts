import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/freehire.valid.json";
import invalid from "../../fixtures/sources/freehire.invalid.json";
import { freehireAdapter } from "@/adapters/freehire";
import { input, mockJson } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
describe("Freehire contract", () => {
  it("quarantines external ATS without fetching or replacing it and preserves attribution", async () => {
    const fetch = mockJson(valid); const result = await freehireAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.items[0]).toMatchObject({ applicationUrl: null, attributionText: "Freehire", attributionUrl: "https://freehire.me/jobs/fixture-developer-1", workMode: "unknown", contractType: "unknown", eligibleCountries: ["BR"], salaryMin: null, salaryMax: null, salaryPeriod: "unknown" });
    expect(result.items[0]).not.toHaveProperty("enrichment");
    expect(Object.fromEntries((fetch.mock.calls[0][0] as URL).searchParams)).toMatchObject({ semantic_ratio: "0", include_description: "true", description_format: "text", q: "developer" });
  });
  it("accepts missing enrichment, unknown fields and missing optional data conservatively", async () => {
    mockJson({ ...valid, data: [{ public_slug: "fixture-only", title: "Developer", extra: "discard" }] });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({ rejectedCount: 0, items: [{ externalId: "fixture-only", company: null, descriptionText: "", workMode: "unknown", eligibleCountries: [], publishedAt: null }] });
  });
  it("counts invalid records and rejects changed envelopes, oversize descriptions and malformed slugs", async () => {
    mockJson(invalid); await expect(freehireAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    mockJson({ data: [valid.data[0], { ...valid.data[0], public_slug: "../admin" }, { ...valid.data[0], description: "x".repeat(100001) }], meta: { total: 3 } });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({
      rejectedCount: 2,
      rejectionReasons: { schema_public_slug_invalid: 1, schema_description_invalid: 1 },
      hasMore: false,
    });
  });
  it("advances offset without following arbitrary upstream next URLs", async () => {
    mockJson({ ...valid, meta: { total: 2, next: "https://169.254.169.254/" } });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({ hasMore: true, nextCursor: { offset: 1 } });
  });
  it("does not accept inherited object keys as work mode enums", async () => {
    mockJson({ ...valid, data: [{ ...valid.data[0], work_mode: "constructor" }] });
    expect((await freehireAdapter.fetchBatch(input())).items[0].workMode).toBe("unknown");
  });
});
