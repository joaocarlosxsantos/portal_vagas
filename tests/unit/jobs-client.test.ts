import { describe, expect, it, vi } from "vitest";
import {
  buildAppendSearchParams,
  createSearchGenerationParams,
  EMPTY_FILTERS_STATE,
  type PostedRangeOption,
} from "@/components/jobs/jobs-filters-panel";
import { createAuthApiClient } from "@/lib/client/auth-api";
import {
  buildJobsSearchQueryString,
  createJobsApiClient,
} from "@/lib/client/jobs-api";
import {
  formatRelativeUtcDate,
  formatSalaryRange,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { mapJobRowToSummaryDto } from "@/db/repositories/job-row-mapper";
import type { JobCatalogDbRow } from "@/db/repositories/job-row-mapper";

describe("jobs client HTTP, URL sanitization and formatters", () => {
  it("reaproveita CSRF em memória, renova uma vez em 403 csrf_invalid e trata 401/409/429/503", async () => {
    let csrfCounter = 0;
    let savedAttempts = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        csrfCounter += 1;
        return new Response(
          JSON.stringify({ csrfToken: `tok-${csrfCounter}` }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.endsWith("/saved") && init?.method === "PUT") {
        savedAttempts += 1;
        if (savedAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: { code: "csrf_invalid", message: "CSRF expirado" },
            }),
            { status: 403, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(
          JSON.stringify({
            action: {
              jobId: "00000000-0000-4000-8000-000000000001",
              savedAt: "2026-12-02T10:00:00.000Z",
              applyClickedAt: null,
              status: "none",
              statusUpdatedAt: "2026-12-02T10:00:00.000Z",
              archivedAt: null,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.startsWith("/api/v1/jobs?cursor=other")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "conflict",
              message: "Cursor pertence a outro contexto.",
            },
          }),
          { status: 409, headers: { "Content-Type": "application/json" } }
        );
      }

      if (url.startsWith("/api/v1/jobs?q=rate")) {
        return new Response(
          JSON.stringify({
            error: { code: "rate_limited", message: "Muitas tentativas" },
          }),
          {
            status: 429,
            headers: {
              "Content-Type": "application/json",
              "Retry-After": "42",
            },
          }
        );
      }

      if (url.startsWith("/api/v1/jobs?q=down")) {
        return new Response(JSON.stringify({ error: { code: "db_down" } }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(
        JSON.stringify({ error: { code: "unauthorized", message: "" } }),
        { status: 401, headers: { "Content-Type": "application/json" } }
      );
    });

    const authClient = createAuthApiClient(fetchMock as unknown as typeof fetch);
    const jobsClient = createJobsApiClient(authClient);

    const saved = await jobsClient.setJobSaved(
      "00000000-0000-4000-8000-000000000001",
      true
    );
    expect(saved.ok).toBe(true);
    expect(csrfCounter).toBe(2);
    expect(savedAttempts).toBe(2);

    const conflict = await jobsClient.searchJobs({ cursor: "other" });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) {
      expect(conflict.status).toBe(409);
      expect(conflict.message).toContain("Cursor");
    }

    const rate = await jobsClient.searchJobs({ q: "rate" });
    expect(rate.ok).toBe(false);
    if (!rate.ok) {
      expect(rate.status).toBe(429);
      expect(rate.retryAfterSeconds).toBe(42);
      expect(rate.message).toContain("42s");
    }

    const down = await jobsClient.searchJobs({ q: "down" });
    expect(down.ok).toBe(false);
    if (!down.ok) {
      expect(down.status).toBe(503);
      expect(down.message).toContain("indisponível");
    }

    const unauth = await jobsClient.searchJobs({ q: "anything" });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) {
      expect(unauth.status).toBe(401);
      expect(unauth.message).toContain("sessão expirou");
    }
  });

  it("sanitiza URLs externas no cliente e preserva rel noopener noreferrer sem nofollow", () => {
    expect(
      sanitizeClientExternalHttpsUrl("https://boards.greenhouse.io/company/jobs/1")
    ).toBe("https://boards.greenhouse.io/company/jobs/1");
    expect(
      sanitizeClientExternalHttpsUrl("https://empresa.gupy.io:443/vaga/1")
    ).toBe("https://empresa.gupy.io/vaga/1");

    const blocked = [
      "javascript:alert(1)",
      "http://empresa.gupy.io/vaga/1",
      "data:text/html,<script>",
      "https://localhost/admin",
      "https://127.0.0.1/steal",
      "https://[::1]/steal",
      "https://user:pass@example.com/vaga",
      "https://example.com:8443/vaga",
      "https://api.internal/vaga",
      "https://еxample.com/vaga",
    ];

    for (const raw of blocked) {
      expect(sanitizeClientExternalHttpsUrl(raw)).toBeNull();
    }

    expect(sanitizeLinkRel()).toBe("noopener noreferrer");
    expect(sanitizeLinkRel()).not.toContain("nofollow");
  });

  it("formata salário, datas relativas determinísticas e query string", () => {
    expect(
      formatSalaryRange({
        min: "5000.00",
        max: "8000.00",
        currency: "BRL",
        period: "month",
      })
    ).toContain("/mês");
    expect(formatSalaryRange(null)).toBe("Salário não informado");

    const refNow = Date.parse("2026-12-01T18:00:00.000Z");
    expect(
      formatRelativeUtcDate("2026-12-01T15:00:00.000Z", refNow)
    ).toBe("há 3h");

    const qs = buildJobsSearchQueryString({
      q: "C# backend",
      stack: ["csharp", "dotnet"],
      workMode: ["remote"],
      hideApplied: true,
      sort: "relevance",
    });
    expect(qs).toContain("q=C%23+backend");
    expect(qs).toContain("stack=csharp&stack=dotnet");
    expect(qs).toContain("work_mode=remote");
    expect(qs).toContain("hide_applied=true");
  });

  it("congela postedAfter por geração de busca nos períodos relativos e só recalcula em nova geração sem cursor", () => {
    vi.useFakeTimers();
    try {
      const baseTime = new Date("2026-12-02T12:00:00.000Z");
      const ranges: Array<Exclude<PostedRangeOption, "">> = [
        "24h",
        "3d",
        "7d",
        "30d",
      ];

      for (const range of ranges) {
        vi.setSystemTime(baseTime);

        const page1 = createSearchGenerationParams(
          "dotnet",
          "newest",
          { ...EMPTY_FILTERS_STATE, postedRange: range },
          20
        );
        expect(page1.postedAfter).toBeTruthy();

        const page1Qs = buildJobsSearchQueryString(page1);
        const page1UrlParams = new URLSearchParams(page1Qs);
        expect(page1UrlParams.get("cursor")).toBeNull();
        expect(page1UrlParams.get("posted_after")).toBe(page1.postedAfter);

        // Avança o relógio 5 segundos antes do usuário clicar em "Carregar mais"
        vi.advanceTimersByTime(5000);

        const page2 = buildAppendSearchParams(page1, "cur_tok_2");
        expect(page2.postedAfter).toBe(page1.postedAfter);
        expect(page2.cursor).toBe("cur_tok_2");

        const page2UrlParams = new URLSearchParams(
          buildJobsSearchQueryString(page2)
        );
        expect(page2UrlParams.get("posted_after")).toBe(
          page1UrlParams.get("posted_after")
        );
        expect(page2UrlParams.get("cursor")).toBe("cur_tok_2");

        // Nova geração explícita ou mudança de período reinicia corte e omite cursor
        const nextRange: Exclude<PostedRangeOption, ""> =
          range === "7d" ? "24h" : "7d";
        const newGenerationSameRange = createSearchGenerationParams(
          "dotnet",
          "newest",
          { ...EMPTY_FILTERS_STATE, postedRange: range },
          20
        );
        expect(newGenerationSameRange.postedAfter).not.toBe(page1.postedAfter);
        expect("cursor" in newGenerationSameRange).toBe(false);

        const changedPeriodGeneration = createSearchGenerationParams(
          "dotnet",
          "newest",
          { ...EMPTY_FILTERS_STATE, postedRange: nextRange },
          20
        );
        expect(changedPeriodGeneration.postedAfter).not.toBe(page1.postedAfter);
        expect(
          new URLSearchParams(
            buildJobsSearchQueryString(changedPeriodGeneration)
          ).get("cursor")
        ).toBeNull();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("retorna erro controlado em recordApplyClick quando tracking assíncrono falha (503 ou erro de rede)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        return new Response(JSON.stringify({ csrfToken: "tok-apply" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/apply-click")) {
        return new Response(
          JSON.stringify({
            error: {
              code: "db_down",
              message: "Serviço temporariamente indisponível.",
            },
          }),
          { status: 503, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(null, { status: 404 });
    });

    const authClient = createAuthApiClient(fetchMock as unknown as typeof fetch);
    const jobsClient = createJobsApiClient(authClient);

    const failed503 = await jobsClient.recordApplyClick(
      "00000000-0000-4000-8000-000000000002"
    );
    expect(failed503.ok).toBe(false);
    if (!failed503.ok) {
      expect(failed503.status).toBe(503);
      expect(failed503.message).toContain("indisponível");
    }

    const networkErrorFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/v1/auth/csrf") {
        return new Response(JSON.stringify({ csrfToken: "tok-apply" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error("Network failure");
    });

    const netJobsClient = createJobsApiClient(
      createAuthApiClient(networkErrorFetch as unknown as typeof fetch)
    );
    const failedNet = await netJobsClient.recordApplyClick(
      "00000000-0000-4000-8000-000000000002"
    );
    expect(failedNet.ok).toBe(false);
  });

  it("expõe externalUrl apenas em JobSummaryDto ativo com URL HTTPS válida", () => {
    const baseRow: JobCatalogDbRow = {
      id: "00000000-0000-4000-8000-000000000010",
      title: "Dev .NET Júnior",
      company: "Empresa Teste",
      description_text: "Descrição",
      stack_tags: ["C#", ".NET"],
      contract_type: "pj",
      work_mode: "remote",
      seniority: "junior",
      location: "Remoto",
      country: "BR",
      eligible_countries: ["BR"],
      salary_min: null,
      salary_max: null,
      currency: null,
      salary_period: "unknown",
      published_at: "2026-12-01T10:00:00.000Z",
      expires_at: null,
      is_active: true,
      job_canonical_url: "https://apply.example.com/jobs/10",
      source_id: "src-1",
      source_key: "gupy",
      listing_application_url: "https://apply.example.com/jobs/10",
      listing_canonical_url: "https://apply.example.com/jobs/10",
      listing_attribution_text: "Via Gupy",
      listing_attribution_url: "https://gupy.io",
      listing_link_rel_policy: "noopener_noreferrer",
      action_saved_at: null,
      action_apply_clicked_at: null,
      action_status: null,
      action_status_updated_at: null,
      action_archived_at: null,
    };

    const active = mapJobRowToSummaryDto(baseRow, new Date("2026-12-02T10:00:00.000Z"));
    expect(active.summary.externalUrl).toBe("https://apply.example.com/jobs/10");

    const inactive = mapJobRowToSummaryDto(
      { ...baseRow, is_active: false },
      new Date("2026-12-02T10:00:00.000Z")
    );
    expect(inactive.summary.externalUrl).toBeNull();

    const unsafe = mapJobRowToSummaryDto(
      {
        ...baseRow,
        job_canonical_url: "javascript:alert(1)",
        listing_application_url: "javascript:alert(1)",
        listing_canonical_url: "http://insecure.example.com/jobs/10",
      },
      new Date("2026-12-02T10:00:00.000Z")
    );
    expect(unsafe.summary.externalUrl).toBeNull();
  });
});
