import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/programathor.valid.json";
import invalid from "../../fixtures/sources/programathor.invalid.json";
import { programathorAdapter } from "@/adapters/programathor";
import { fetchProgramathorHtml } from "@/adapters/safe-http";
import type { SourceFetchInput } from "@/adapters/contracts";

afterEach(() => vi.unstubAllGlobals());

function input(overrides: Partial<SourceFetchInput> = {}): SourceFetchInput {
  return { scopeKey: "default", cursor: null, limit: 1, signal: new AbortController().signal, ...overrides };
}

function mockHtml(...html: string[]) {
  const fetch = vi.fn().mockImplementation(async () => {
    const next = html.shift();
    if (next === undefined) throw new Error("Unexpected upstream request");
    return new Response(next, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("ProgramaThor adapter", () => {
  it("parses one public listing and a bounded detail, preserving only explicit fields", async () => {
    const fetch = mockHtml(valid.listingHtml, valid.detailHtml);
    const result = await programathorAdapter.fetchBatch(input());

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map((call) => (call[0] as URL).toString())).toEqual([
      "https://programathor.com.br/jobs-city/remoto",
      "https://programathor.com.br/jobs/12345-desenvolvedor-backend",
    ]);
    expect(result).toMatchObject({
      hasMore: true, nextCursor: { page: 2 }, scopeAuthoritative: false,
      items: [{
        externalId: "12345", title: "Desenvolvedor Backend", company: "Empresa Exemplo",
        sourceJobUrl: "https://programathor.com.br/jobs/12345-desenvolvedor-backend",
        applicationUrl: "https://programathor.com.br/jobs/12345-desenvolvedor-backend",
        descriptionText: expect.stringContaining("Desenvolver serviços de exemplo"),
        contractType: "pj", seniority: "mid", workMode: "remote", stackTags: ["node.js", "postgresql"],
        publishedAt: null, extractionEvidence: { publishedDateText: "04/12/2026" }, attributionText: "ProgramaThor",
      }],
    });
    expect(JSON.stringify(result)).not.toMatch(/<script|dangerouslySetInnerHTML/i);
  });

  it("paginates only through the fixed public listing query and accepts a capped cursor", async () => {
    const fetch = mockHtml(valid.listingHtml, valid.detailHtml);
    const result = await programathorAdapter.fetchBatch(input({ cursor: { page: 2 } }));
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://programathor.com.br/jobs-city/remoto?page=2");
    expect(result.nextCursor).toEqual({ page: 3 });

    await expect(programathorAdapter.fetchBatch(input({ cursor: { page: 101 } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
    await expect(programathorAdapter.fetchBatch(input({ cursor: { url: "https://example.invalid" } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
  });

  it("rejects a changed listing contract without turning it into an authoritative empty snapshot", async () => {
    mockHtml(invalid.listingHtml);
    await expect(programathorAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
  });

  it("does not fetch outside the approved scope or parse a malformed detail as a job", async () => {
    const fetch = mockHtml(valid.listingHtml, invalid.detailHtml);
    await expect(programathorAdapter.fetchBatch(input({ scopeKey: "other" }))).rejects.toMatchObject({ errorCode: "unknown_scope" });
    await expect(programathorAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("blocks arbitrary detail paths, redirects, and credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: "https://example.invalid/" } }));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    await expect(fetchProgramathorHtml({ kind: "detail", id: "1", slug: "job?url=example.invalid" }, signal)).rejects.toMatchObject({ errorCode: "invalid_detail_path" });
    expect(fetch).not.toHaveBeenCalled();

    await expect(fetchProgramathorHtml({ kind: "listing", page: 1 }, signal)).rejects.toMatchObject({ errorCode: "redirect_blocked" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((fetch.mock.calls[0]![0] as URL).origin).toBe("https://programathor.com.br");
    expect(fetch.mock.calls[0]![1]).toMatchObject({ redirect: "manual", credentials: "omit", headers: { accept: "text/html" } });
    expect(JSON.stringify(fetch.mock.calls[0]![1]?.headers)).not.toMatch(/authorization|cookie/i);
  });
});
