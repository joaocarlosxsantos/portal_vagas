import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/gupy.valid.json";
import invalid from "../../fixtures/sources/gupy.invalid.json";
import { gupyAdapter } from "@/adapters/gupy";
import { htmlToText } from "@/adapters/html-to-text";
import { prepareValidatedBatchForCommit } from "@/services/sync/schemas";
import { input, mockJson } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
describe("Gupy contract", () => {
  it("normalizes HTML, date, attribution and work mode without inventing CLT", async () => {
    const fetch = mockJson(valid); const result = await gupyAdapter.fetchBatch(input());
    expect(result.items[0]).toMatchObject({ externalId: "81001", company: "Fixture Company", workMode: "remote", contractType: "unknown", salaryMin: null, attributionText: "Gupy", canonicalUrl: "https://fixture-company.gupy.io/jobs/81001", publishedAt: new Date("2026-11-30T10:00:00Z") });
    expect(result.items[0].descriptionText).not.toContain("doNotExecute");
    expect(result.items[0]).not.toHaveProperty("untrustedExtra");
    expect(result.items[0].extractionEvidence).toMatchObject({ companyId: "901" });
    expect(result.scopeAuthoritative).toBe(false);
    expect(result.items[0].contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await gupyAdapter.fetchBatch(input())).items[0].contentHash).toBe(result.items[0].contentHash);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((fetch.mock.calls[0][0] as URL).searchParams.get("jobName")).toBe("developer");
  });
  it("rejects changed envelope and unsafe URLs, counting invalid rows as partial", async () => {
    mockJson(invalid); await expect(gupyAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    mockJson({ ...valid, data: [valid.data[0], { ...valid.data[0], id: null }, { ...valid.data[0], jobUrl: "https://gupy.io.evil.example/1" }], pagination: { total: 3 } });
    const result = await gupyAdapter.fetchBatch(input()); expect(result.rejectedCount).toBe(2);
    expect(prepareValidatedBatchForCommit(result, 0)).toMatchObject({ ok: true, fetchedCount: 3, batchRejectedCount: 2, terminalRunState: "partial", scopeAuthoritative: false });
  });
  it("paginates by upstream row count including rejected rows and rejects cursor URL/config", async () => {
    mockJson({ ...valid, pagination: { total: 2 } });
    expect(await gupyAdapter.fetchBatch(input())).toMatchObject({ hasMore: true, nextCursor: { offset: 1 } });
    await expect(gupyAdapter.fetchBatch(input({ cursor: { offset: "https://169.254.169.254" } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
    await expect(gupyAdapter.fetchBatch(input({ scopeKey: "https://evil.example" }))).rejects.toMatchObject({ errorCode: "unknown_scope" });
  });
  it("does not manufacture a valid date from an impossible calendar date", async () => {
    mockJson({ ...valid, data: [{ ...valid.data[0], publishedDate: "2026-02-31T00:00:00Z" }] });
    expect((await gupyAdapter.fetchBatch(input())).items[0].publishedAt).toBeNull();
  });
  it("scans hostile HTML linearly and yields so the batch abort deadline is observed", async () => {
    const hostile = "<a>".repeat(33_333);
    const started = performance.now();
    expect(htmlToText(hostile)).toBe("");
    expect(performance.now() - started).toBeLessThan(1000);

    mockJson({ ...valid, data: Array.from({ length: 20 }, (_, index) => ({ ...valid.data[0], id: String(index), description: "plain text" })) });
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error("normalization deadline")), 0);
    await expect(gupyAdapter.fetchBatch(input({ signal: controller.signal }))).rejects.toThrow("normalization deadline");
  });
});
