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
    expect(Object.fromEntries((fetch.mock.calls[0][0] as URL).searchParams)).toMatchObject({ semantic_ratio: "0", include_description: "true", description_format: "text", q: "software engineer" });
  });
  it("narrows query scope via trusted catalog scopes and rejects unknown scopes", async () => {
    const fetch = mockJson(valid);
    await freehireAdapter.fetchBatch(input({ scopeKey: "freehire-backend" }));
    await freehireAdapter.fetchBatch(input({ scopeKey: "freehire-dotnet" }));
    await freehireAdapter.fetchBatch(input({ scopeKey: "freehire-typescript" }));
    expect((fetch.mock.calls[0][0] as URL).searchParams.get("q")).toBe("backend");
    expect((fetch.mock.calls[1][0] as URL).searchParams.get("q")).toBe(".NET");
    expect((fetch.mock.calls[2][0] as URL).searchParams.get("q")).toBe("TypeScript");
    await expect(freehireAdapter.fetchBatch(input({ scopeKey: "https://evil.example" }))).rejects.toMatchObject({ errorCode: "unknown_scope" });
  });
  it("accepts missing enrichment, unknown fields and missing optional data conservatively", async () => {
    mockJson({ ...valid, data: [{ public_slug: "fixture-only", title: "Developer", extra: "discard" }] });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({ rejectedCount: 0, items: [{ externalId: "fixture-only", company: null, descriptionText: "", workMode: "unknown", eligibleCountries: [], publishedAt: null }] });
  });
  it("counts invalid records and rejects changed envelopes, oversize descriptions and malformed slugs", async () => {
    mockJson(invalid); await expect(freehireAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    mockJson({
      data: [
        valid.data[0],
        { ...valid.data[0], public_slug: "../admin" },
        { ...valid.data[0], description: "x".repeat(100001) },
        { ...valid.data[0], public_slug: "bad-country", countries: ["BRA"] },
        { ...valid.data[0], public_slug: "bad-skills", skills: [""] },
        { ...valid.data[0], public_slug: "nul-desc", description: "hello\u0000world" },
      ],
      meta: { total: 6 },
    });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({
      rejectedCount: 5,
      rejectionReasons: {
        schema_public_slug_invalid: 1,
        schema_description_invalid: 1,
        schema_countries_invalid: 1,
        schema_skills_invalid: 1,
        normalization_invalid_text_control: 1,
      },
      hasMore: false,
    });
  });
  it("advances offset without following arbitrary upstream next URLs and stops at the bounded ceiling", async () => {
    mockJson({ ...valid, meta: { total: 2, next: "https://169.254.169.254/" } });
    expect(await freehireAdapter.fetchBatch(input())).toMatchObject({ hasMore: true, nextCursor: { offset: 1 } });

    const page = Array.from({ length: 100 }, (_, i) => ({ ...valid.data[0], public_slug: `fixture-${i}`, external_id: `fh-${i}` }));
    mockJson({ data: page, meta: { total: 5000 } });
    expect(await freehireAdapter.fetchBatch(input({ cursor: { offset: 900 } }))).toMatchObject({
      hasMore: false,
      nextCursor: null,
      scopeAuthoritative: false,
    });

    mockJson({ data: [], meta: { total: 5000 } });
    await expect(freehireAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "pagination_stalled" });
  });
  it("does not accept inherited object keys as work mode enums", async () => {
    mockJson({ ...valid, data: [{ ...valid.data[0], work_mode: "constructor" }] });
    expect((await freehireAdapter.fetchBatch(input())).items[0].workMode).toBe("unknown");
  });
});
