import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/jobgether.valid.json";
import invalid from "../../fixtures/sources/jobgether.invalid.json";
import { jobgetherAdapter } from "@/adapters/jobgether";
import { input, mockJson } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
describe("Jobgether contract", () => {
  it("caps request size and never treats anywhere/search region as Brazil evidence", async () => {
    const fetch = mockJson(valid);
    const result = await jobgetherAdapter.fetchBatch(input({ scopeKey: "developers-anywhere" }));
    expect(result.items[0]).toMatchObject({ eligibleCountries: [], country: null, publishedAt: null, salaryPeriod: "unknown", attributionText: "Jobgether", applicationUrl: valid.jobs[0].url });
    expect(result.items[0].descriptionText).toBe("Remote role");
    const url = fetch.mock.calls[0][0] as URL;
    expect(url.origin + url.pathname).toBe("https://jobgether.com/api/v1/jobs");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ locations: "anywhere", sort: "date", limit: "25", page: "1" });
    await jobgetherAdapter.fetchBatch(input());
    expect((fetch.mock.calls[1][0] as URL).searchParams.get("locations")).toBe("brazil");
  });
  it("rejects altered envelope and foreign destinations; handles absent data", async () => {
    mockJson(invalid); await expect(jobgetherAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    mockJson({ ...valid, jobs: [{ ...valid.jobs[0], url: "https://eviljobgether.com/1" }, null, { ...valid.jobs[0], company: null, description: null }] });
    expect(await jobgetherAdapter.fetchBatch(input())).toMatchObject({ rejectedCount: 2, items: [{ company: null, descriptionText: "" }] });
  });
  it("stops successfully at ten pages without claiming a complete snapshot", async () => {
    mockJson({ ...valid, pagination: { hasMore: true } });
    expect(await jobgetherAdapter.fetchBatch(input())).toMatchObject({ hasMore: true, nextCursor: { page: 2 } });
    expect(await jobgetherAdapter.fetchBatch(input({ cursor: { page: 10 } }))).toMatchObject({ hasMore: false, nextCursor: null, scopeAuthoritative: false });
    await expect(jobgetherAdapter.fetchBatch(input({ cursor: { page: 11 } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
  });
});
