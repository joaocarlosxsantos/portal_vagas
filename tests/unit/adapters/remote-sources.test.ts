import { afterEach, describe, expect, it, vi } from "vitest";
import remoteokValid from "../../fixtures/sources/remoteok.valid.json";
import remoteokInvalid from "../../fixtures/sources/remoteok.invalid.json";
import himalayasValid from "../../fixtures/sources/himalayas.valid.json";
import himalayasInvalid from "../../fixtures/sources/himalayas.invalid.json";
import jobicyValid from "../../fixtures/sources/jobicy.valid.json";
import jobicyInvalid from "../../fixtures/sources/jobicy.invalid.json";
import { remoteokAdapter } from "@/adapters/remoteok";
import { himalayasAdapter } from "@/adapters/himalayas";
import * as htmlToTextModule from "@/adapters/html-to-text";
import { jobicyAdapter } from "@/adapters/jobicy";
import { input, mockJson } from "./helpers";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Remote OK adapter", () => {
  it("skips the legal row, keeps attribution, and uses a follow link policy", async () => {
    const fetch = mockJson(remoteokValid);
    const result = await remoteokAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://remoteok.com/api");
    expect(result).toMatchObject({ hasMore: false, scopeAuthoritative: false, items: [{ externalId: "12345", attributionText: "Remote OK", linkRelPolicy: "noopener_noreferrer", workMode: "remote", stackTags: ["nodejs", "typescript"] }] });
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

  it("excludes non-tech jobs and false Developer parentCategories without incrementing rejectedCount", async () => {
    const fixture = himalayasValid.jobs[0]!;
    mockJson({
      jobs: [
        { ...fixture, guid: "https://himalayas.app/jobs/1", title: "VP Managed Care", description: "<p>Healthcare leadership.</p>", categories: ["Healthcare"], parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/2", title: "PROFESSOR I A - LOGÍSTICA", description: "<p>Ensino presencial.</p>", categories: ["Education"], parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/3", title: "Account Manager, Restaurant SaaS & AI", description: "<p>Drive SaaS sales and use SQL dashboards.</p>", categories: ["Sales"], parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/4", title: "Military Operations Expert – UK", description: "<p>Defense advisory.</p>", categories: ["Operations"], parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/5", title: "Intelligence & Surveillance Expert – EU", description: "<p>Evaluate defense AI outputs.</p>", categories: ["Operations"], parentCategories: ["Developer"] },
      ],
      nextCursor: "c2",
    });

    const result = await himalayasAdapter.fetchBatch(input());
    expect(result).toMatchObject({
      items: [],
      rejectedCount: 0,
      hasMore: true,
      nextCursor: { cursor: "c2" },
    });
  });

  it("keeps legitimate EN, PT, and ES tech roles even when parentCategories is empty", async () => {
    const fixture = himalayasValid.jobs[0]!;
    mockJson({
      jobs: [
        { ...fixture, guid: "https://himalayas.app/jobs/en", title: "Full-Stack Developer", description: "<p>Build web apps.</p>", parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/pt", title: "Cientista de Dados PL/SR", description: "<p>Modelagem estatística.</p>", parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/sre", title: "Senior SRE", description: "<p>Reliability and observability.</p>", parentCategories: [] },
        { ...fixture, guid: "https://himalayas.app/jobs/es", title: "Desarrollador Backend", description: "<p>Servicios distribuidos.</p>", parentCategories: [] },
      ],
      nextCursor: null,
    });

    const result = await himalayasAdapter.fetchBatch(input());
    expect(result.rejectedCount).toBe(0);
    expect(result.items.map((item) => item.externalId)).toEqual([
      "https://himalayas.app/jobs/en",
      "https://himalayas.app/jobs/pt",
      "https://himalayas.app/jobs/sre",
      "https://himalayas.app/jobs/es",
    ]);
  });

  it("accepts live Unix-second pubDate and numeric timezoneRestrictions safely while rejecting out-of-range values", async () => {
    const fixture = himalayasValid.jobs[0]!;
    mockJson({
      jobs: [
        { ...fixture, guid: "https://himalayas.app/jobs/live", title: "Senior Software Engineer", pubDate: 1796734807, timezoneRestrictions: [-10, -9, -8, -7, -6, -5, 14] },
        { ...fixture, guid: "https://himalayas.app/jobs/bad-date", title: "Senior Software Engineer", pubDate: 1e20 },
        { ...fixture, guid: "https://himalayas.app/jobs/bad-tz", title: "Senior Software Engineer", timezoneRestrictions: [99] },
      ],
      nextCursor: null,
    });

    const result = await himalayasAdapter.fetchBatch(input());
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      externalId: "https://himalayas.app/jobs/live",
      extractionEvidence: {
        updatedAt: "2026-12-08T13:00:07.000Z",
        timezoneRestrictions: ["-10", "-9", "-8", "-7", "-6", "-5", "14"],
      },
    });
    expect(result.rejectedCount).toBe(2);
    expect(result.rejectionReasons).toEqual({
      schema_record_invalid: 2,
    });
  });

  it("rejects invalid limit with batchLimit and converts description HTML once per eligible job", async () => {
    await expect(himalayasAdapter.fetchBatch(input({ limit: Number.NaN }))).rejects.toMatchObject({ errorCode: "invalid_limit" });
    await expect(himalayasAdapter.fetchBatch(input({ limit: 0 }))).rejects.toMatchObject({ errorCode: "invalid_limit" });

    const htmlSpy = vi.spyOn(htmlToTextModule, "htmlToText");
    mockJson(himalayasValid);
    const result = await himalayasAdapter.fetchBatch(input());
    expect(result.items).toHaveLength(1);
    expect(htmlSpy).toHaveBeenCalledTimes(1);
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

  it("rejects invalid limit with batchLimit", async () => {
    await expect(jobicyAdapter.fetchBatch(input({ limit: Number.NaN }))).rejects.toMatchObject({ errorCode: "invalid_limit" });
    await expect(jobicyAdapter.fetchBatch(input({ limit: 0 }))).rejects.toMatchObject({ errorCode: "invalid_limit" });
  });
});
