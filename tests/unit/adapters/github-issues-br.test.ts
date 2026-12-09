import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/github-issues-br.valid.json";
import invalid from "../../fixtures/sources/github-issues-br.invalid.json";
import { githubIssuesBrAdapter } from "@/adapters/github-issues-br";
import { input, mockJson } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

describe("GitHub Issues BR contract", () => {
  it("uses the fixed repo catalog and documented text response, maps an issue, and omits pull requests", async () => {
    const fetch = mockJson(valid);
    const result = await githubIssuesBrAdapter.fetchBatch(input());
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = fetch.mock.calls[0] as [URL, RequestInit];
    expect(url.toString()).toBe("https://api.github.com/repos/backend-br/vagas/issues?state=open&sort=updated&direction=desc&per_page=30&page=1");
    expect(options.headers).toMatchObject({
      accept: "application/vnd.github.text+json",
      "X-GitHub-Api-Version": "2026-03-10",
      "User-Agent": "RadarDev/1.0",
    });
    expect(result).toMatchObject({ rejectedCount: 0, hasMore: true, nextCursor: { repository: 1, page: 1 }, scopeAuthoritative: false });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      externalId: "backend-br/vagas#123",
      sourceJobUrl: "https://github.com/backend-br/vagas/issues/123",
      applicationUrl: "https://github.com/backend-br/vagas/issues/123",
      descriptionText: "Envie seu currículo e detalhes da experiência pelo formulário da empresa.",
      publishedAt: new Date("2026-12-01T12:00:00Z"),
      attributionText: "GitHub Issues BR",
      extractionEvidence: { repository: "backend-br/vagas", labels: ["backend", "dotnet"], updatedAt: "2026-12-02T12:30:00Z" },
    });
  });

  it("rejects changed envelopes and malformed records, and never accepts user-supplied repo paths", async () => {
    mockJson(invalid);
    await expect(githubIssuesBrAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    mockJson([{ number: 1, title: "ok", html_url: "https://github.com.evil.test/backend-br/vagas/issues/1" }]);
    expect(await githubIssuesBrAdapter.fetchBatch(input())).toMatchObject({ rejectedCount: 1, items: [] });
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(githubIssuesBrAdapter.fetchBatch(input({ cursor: { repository: 2, page: 1, path: "../../etc" } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("continues the allowlisted repositories one request at a time", async () => {
    const fetch = mockJson([]);
    const result = await githubIssuesBrAdapter.fetchBatch(input({ cursor: { repository: 1, page: 1 } }));
    expect((fetch.mock.calls[0]![0] as URL).pathname).toBe("/repos/dotnetdevbr/vagas/issues");
    expect(result).toMatchObject({ hasMore: true, nextCursor: { repository: 2, page: 1 } });
    const final = await githubIssuesBrAdapter.fetchBatch(input({ cursor: { repository: 2, page: 1 } }));
    expect(final).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it("advances the page cursor only when a full GitHub page is returned", async () => {
    const record = valid[0]!;
    const page = Array.from({ length: 30 }, (_, index) => ({
      ...record,
      number: index + 1,
      html_url: `https://github.com/backend-br/vagas/issues/${index + 1}`,
    }));
    mockJson(page);
    expect(await githubIssuesBrAdapter.fetchBatch(input())).toMatchObject({
      hasMore: true, nextCursor: { repository: 0, page: 2 }, items: expect.any(Array),
    });
    expect(await githubIssuesBrAdapter.fetchBatch(input({ cursor: { repository: 0, page: 10 } }))).toMatchObject({
      hasMore: true, nextCursor: { repository: 1, page: 1 }, scopeAuthoritative: false,
    });
    const lastRepoPage = Array.from({ length: 30 }, (_, index) => ({
      ...record,
      number: index + 1,
      html_url: `https://github.com/frontendbr/vagas/issues/${index + 1}`,
    }));
    mockJson(lastRepoPage);
    expect(await githubIssuesBrAdapter.fetchBatch(input({ cursor: { repository: 2, page: 10 } }))).toMatchObject({
      hasMore: false, nextCursor: null, scopeAuthoritative: false,
    });
  });

  it("keeps the optional token on the fixed GitHub origin and rejects redirects", async () => {
    const originalToken = process.env.GITHUB_JOBS_TOKEN;
    process.env.GITHUB_JOBS_TOKEN = "unit-test-token";
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://attacker.invalid/collect" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      await expect(githubIssuesBrAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "redirect_blocked" });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect((fetch.mock.calls[0]![0] as URL).origin).toBe("https://api.github.com");
      expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: "manual", headers: { authorization: "Bearer unit-test-token" } });
    } finally {
      if (originalToken === undefined) delete process.env.GITHUB_JOBS_TOKEN;
      else process.env.GITHUB_JOBS_TOKEN = originalToken;
    }
  });

  it("turns GitHub's exhausted 403 budget into a bounded retry from RateLimit-Reset", async () => {
    const reset = String(Math.ceil(Date.now() / 1000) + 120);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", {
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset },
    })));
    let caught: unknown;
    try { await githubIssuesBrAdapter.fetchBatch(input()); } catch (error) { caught = error; }
    expect(caught).toMatchObject({
      category: "rate_limit", errorCode: "github_rate_limit", httpStatus: 403,
      retryAfterSeconds: expect.any(Number),
    });
    expect((caught as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThanOrEqual(119);
    expect((caught as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(121);
  });
});
