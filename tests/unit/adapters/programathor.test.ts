import { afterEach, describe, expect, it, vi } from "vitest";
import valid from "../../fixtures/sources/programathor.valid.json";
import invalid from "../../fixtures/sources/programathor.invalid.json";
import { programathorAdapter } from "@/adapters/programathor";
import { fetchProgramathorHtml } from "@/adapters/safe-http";
import type { SourceFetchInput } from "@/adapters/contracts";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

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
    vi.useFakeTimers();
    const pending = programathorAdapter.fetchBatch(input());
    await vi.advanceTimersByTimeAsync(3000);
    const result = await pending;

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
        contractType: "pj", seniority: "mid", workMode: "remote", stackTags: ["nodejs", "postgresql"],
        publishedAt: null, extractionEvidence: { publishedDateText: "04/12/2026" }, attributionText: "ProgramaThor",
      }],
    });
    expect(JSON.stringify(result)).not.toMatch(/<script|dangerouslySetInnerHTML/i);
  });

  it("paginates only through the fixed public listing query and accepts a capped cursor", async () => {
    const fetch = mockHtml(valid.listingHtml, valid.detailHtml);
    vi.useFakeTimers();
    const pending = programathorAdapter.fetchBatch(input({ cursor: { page: 2 } }));
    await vi.advanceTimersByTimeAsync(3000);
    const result = await pending;
    expect((fetch.mock.calls[0]![0] as URL).toString()).toBe("https://programathor.com.br/jobs-city/remoto?page=2");
    expect(result.nextCursor).toEqual({ page: 3, offset: 0 });

    await expect(programathorAdapter.fetchBatch(input({ cursor: { page: 101 } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
    await expect(programathorAdapter.fetchBatch(input({ cursor: { url: "https://example.invalid" } }))).rejects.toMatchObject({ errorCode: "invalid_cursor" });
  });

  it("continues within a listing page without skipping jobs and keeps one detail per batch", async () => {
    const listing = `<main><a href="/jobs/1-backend"><h2>Backend 1</h2></a><a href="/jobs/2-backend"><h2>Backend 2</h2></a><a href="/jobs/3-backend"><h2>Backend 3</h2></a></main>`;
    const detail = (title: string) => `<main><h1>${title}</h1><article><p>Descrição: texto</p></article></main>`;
    const fetch = mockHtml(listing, detail("Um"), listing, detail("Dois"), listing, detail("Três"));
    vi.useFakeTimers();
    const ids: string[] = [];
    let cursor: SourceFetchInput["cursor"] = null;
    do {
      const pending = programathorAdapter.fetchBatch(input({ cursor, limit: 100 }));
      await vi.advanceTimersByTimeAsync(3000);
      const result = await pending;
      ids.push(...result.items.map((item) => item.externalId));
      cursor = result.nextCursor;
    } while (cursor !== null);
    expect(ids).toEqual(["1", "2", "3"]);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("parses a hostile detail with many headings and siblings in one bounded pass", async () => {
    const hostile = `<main><h1>Backend</h1><article>${Array.from({ length: 1400 }, (_, i) => `<h3>Requisitos ${i}</h3><p>Texto ${i}</p>`).join("")}</article></main>`;
    mockHtml(`<main><a href="/jobs/1-backend">Backend</a></main>`, hostile);
    vi.useFakeTimers();
    const pending = programathorAdapter.fetchBatch(input());
    await vi.advanceTimersByTimeAsync(3000);
    const result = await pending;
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.descriptionText).toContain("Requisitos 1399");
  });

  it("rejects a changed listing contract without turning it into an authoritative empty snapshot", async () => {
    mockHtml(invalid.listingHtml);
    await expect(programathorAdapter.fetchBatch(input())).rejects.toMatchObject({ errorCode: "malformed_contract" });
  });

  it("does not fetch outside the approved scope or parse a malformed detail as a job", async () => {
    const fetch = mockHtml(valid.listingHtml, invalid.detailHtml);
    vi.useFakeTimers();
    await expect(programathorAdapter.fetchBatch(input({ scopeKey: "other" }))).rejects.toMatchObject({ errorCode: "unknown_scope" });
    const pending = programathorAdapter.fetchBatch(input());
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toMatchObject({ items: [], rejectedCount: 1, rejectionReasons: { normalization_malformed_contract: 1 } });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("extracts plain-text description from real ProgramaThor layout without article or main", async () => {
    const detailWithoutArticleOrMain = `<!doctype html><html><body>
      <div class="wrapper-header-job-show"><h1>Desenvolvedor(a) Mobile Flutter - Sênior</h1></div>
      <div class="col-md-9">
        <div class="wrapper-content-job-show">
          <h2><a href="/companies/456-ubuntu-future-labs">Ubuntu Future Labs</a></h2>
          <p>PJ</p><p>Home Office (Remoto)</p>
          <div class="line-height-2-4">
            <h3>Descrição da empresa</h3>
            <p>Empresa de tecnologia &amp; inovação.</p>
            <h3>Requisitos</h3>
            <ul><li>Flutter</li><li>Dart</li></ul>
          </div>
        </div>
      </div>
    </body></html>`;
    mockHtml(valid.listingHtml, detailWithoutArticleOrMain);
    vi.useFakeTimers();
    const pending = programathorAdapter.fetchBatch(input());
    await vi.advanceTimersByTimeAsync(3000);
    const result = await pending;

    expect(result.rejectedCount).toBe(0);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      title: "Desenvolvedor(a) Mobile Flutter - Sênior",
      company: "Ubuntu Future Labs",
      workMode: "remote",
    });
    expect(result.items[0]!.descriptionText).toContain("Empresa de tecnologia & inovação.");
    expect(result.items[0]!.descriptionText).toContain("Flutter");
    expect(result.items[0]!.descriptionText).not.toMatch(/<[a-z][\s\S]*>/i);
  });

  it("rejects a detail page when descriptionText is empty instead of emitting a silent empty job", async () => {
    const detailWithEmptyDescription = `<!doctype html><html><body>
      <div class="wrapper-header-job-show"><h1>Vaga Sem Descrição</h1></div>
      <div class="wrapper-content-job-show"></div>
    </body></html>`;
    mockHtml(valid.listingHtml, detailWithEmptyDescription);
    vi.useFakeTimers();
    const pending = programathorAdapter.fetchBatch(input());
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toMatchObject({
      items: [],
      rejectedCount: 1,
      rejectionReasons: { normalization_empty_description: 1 },
    });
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
