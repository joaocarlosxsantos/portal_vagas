import { afterEach, describe, expect, it, vi } from "vitest";
import remoteokValid from "../../fixtures/sources/remoteok.valid.json";
import remoteokInvalid from "../../fixtures/sources/remoteok.invalid.json";
import himalayasValid from "../../fixtures/sources/himalayas.valid.json";
import himalayasInvalid from "../../fixtures/sources/himalayas.invalid.json";
import jobicyValid from "../../fixtures/sources/jobicy.valid.json";
import jobicyInvalid from "../../fixtures/sources/jobicy.invalid.json";
import { remoteokAdapter } from "@/adapters/remoteok";
import { himalayasAdapter } from "@/adapters/himalayas";
import { jobicyAdapter } from "@/adapters/jobicy";
import { input, mockJson } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

describe("Remote OK adapter", () => {
  it("skips the legal row, keeps attribution, and uses a follow link policy", async () => {
    const fetch = mockJson(remoteokValid);
    const result = await remoteokAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://remoteok.com/api");
    expect(result).toMatchObject({ hasMore: false, scopeAuthoritative: false, items: [{ externalId: "12345", attributionText: "Remote OK", linkRelPolicy: "noopener_noreferrer", workMode: "remote", stackTags: ["node.js", "typescript"] }] });
    await expect(remoteokAdapter.fetchBatch(input({ cursor: { page: 2 } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
    mockJson(remoteokInvalid);
    await expect(remoteokAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
  });
});

describe("Himalayas adapter", () => {
  it("preserves applicationLink and records pubDate as update evidence, not publication", async () => {
    const fetch = mockJson(himalayasValid);
    const result = await himalayasAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://himalayas.app/jobs/api?limit=20");
    expect(result).toMatchObject({ hasMore: true, nextCursor: { cursor: "next-token" }, items: [{ sourceJobUrl: "https://himalayas.app/jobs/engineering/example-company-senior-engineer", applicationUrl: "https://ats.example/jobs/123?source=himalayas", publishedAt: null, attributionText: "Himalayas", attributionUrl: "https://himalayas.app/jobs/engineering/example-company-senior-engineer", extractionEvidence: { updatedAt: "2026-12-03T12:00:00+00:00" }, salaryPeriod: "year", salaryMin: "90000" }] });
    mockJson(himalayasInvalid);
    const invalid = await himalayasAdapter.fetchBatch(input());
    expect(invalid).toMatchObject({ items: [], rejectedCount: 1 });
  });

  it("omits salary when the live currency or period is not recognized", async () => {
    const fixture = himalayasValid.jobs[0]!;
    mockJson({ jobs: [{ ...fixture, salaryPeriod: "negotiable" }], nextCursor: null });
    const unknownPeriod = await himalayasAdapter.fetchBatch(input());
    expect(unknownPeriod.items[0]).toMatchObject({ salaryMin: null, salaryMax: null, currency: null, salaryPeriod: "unknown" });

    mockJson({ jobs: [{ ...fixture, currency: "usd" }], nextCursor: null });
    const unknownCurrency = await himalayasAdapter.fetchBatch(input());
    expect(unknownCurrency.items[0]).toMatchObject({ salaryMin: null, salaryMax: null, currency: null, salaryPeriod: "unknown" });
  });
});

describe("Jobicy adapter", () => {
  it("uses a rolling-window cursor without treating the feed as authoritative", async () => {
    const fetch = mockJson(jobicyValid);
    const result = await jobicyAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://jobicy.com/api/jobs?count=100&tag=developer&geo=brazil");
    expect(result).toMatchObject({ rejectedCount: 0, hasMore: true, nextCursor: { cursor: "cursor-v1" }, scopeAuthoritative: false, items: [{ applicationUrl: "https://jobicy.com/jobs/98765-backend-engineer", publishedAt: new Date("2026-12-03T12:00:00+00:00"), salaryPeriod: "month", salaryMin: "8000", attributionText: "Jobicy" }] });
    const second = mockJson({ jobs: [], nextCursor: null });
    expect(await jobicyAdapter.fetchBatch(input({ cursor: { cursor: "opaque" } }))).toMatchObject({ hasMore: false, nextCursor: null, scopeAuthoritative: false });
    expect((second.mock.calls[0]![0] as URL).searchParams.get("cursor")).toBe("opaque");
    mockJson(jobicyInvalid);
    await expect(jobicyAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
  });

  it("restarts from page one when Jobicy rejects an expired cursor", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 400, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(Response.json({ jobs: [], nextCursor: null, hasMore: false }));
    vi.stubGlobal("fetch", fetch);
    const result = await jobicyAdapter.fetchBatch(input({ cursor: { cursor: "expired" } }));
    expect(result).toMatchObject({ hasMore: false, nextCursor: null, scopeAuthoritative: false });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((fetch.mock.calls[0]![0] as URL).searchParams.get("cursor")).toBe("expired");
    expect((fetch.mock.calls[1]![0] as URL).searchParams.has("cursor")).toBe(false);
  });
});
