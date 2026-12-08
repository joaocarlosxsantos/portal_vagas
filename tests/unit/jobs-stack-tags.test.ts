import { describe, expect, it } from "vitest";
import {
  buildStackFacets,
  buildStackFacetsFromCounts,
  canonicalizeTechnologyTag,
  extractTechnologyTags,
  normalizeHistoricalStackTags,
  technologyTagLabel,
} from "@/services/jobs/stack-tags";
import { mapJobRowToSummaryDto } from "@/db/repositories/job-row-mapper";

describe("stack tags de tecnologias", () => {
  it("normaliza variantes e descarta tags de contrato/categoria", () => {
    expect(canonicalizeTechnologyTag("ReactJS")).toBe("react");
    expect(canonicalizeTechnologyTag("react.js")).toBe("react");
    expect(canonicalizeTechnologyTag("Full-time")).toBeNull();
    expect(canonicalizeTechnologyTag("Senior")).toBeNull();
  });

  it("extrai tecnologias conhecidas do título e da descrição quando a fonte omite tags", () => {
    expect(
      extractTechnologyTags([], "Pessoa Desenvolvedora ReactJS", "Experiência com PostgreSQL, Terraform e C#.")
    ).toEqual(["csharp", "postgresql", "react", "terraform"]);
  });

  it("não confunde C++ com C nem 'Go to' com a linguagem Go", () => {
    const proseTags = extractTechnologyTags(
      [],
      "C++ Engineer",
      "Go to the next step to apply."
    );
    expect(proseTags).not.toContain("c");
    expect(proseTags).not.toContain("go");
    expect(extractTechnologyTags([], "Go Developer", "Experience with C.")).toEqual([
      "c",
      "go",
    ]);
  });

  it("conta vagas distintas por tag canônica e remove lixo e duplicatas", () => {
    expect(
      buildStackFacets([
        { job_id: "a", tag: "ReactJS" },
        { job_id: "a", tag: "react" },
        { job_id: "b", tag: "React.js" },
        { job_id: "b", tag: "full-time" },
      ])
    ).toEqual([{ value: "react", label: "React", count: 2 }]);
  });

  it("mantém contagens acima de 50 mil vagas", () => {
    const rows = Array.from({ length: 50_001 }, (_, index) => ({
      job_id: `job-${index}`,
      tag: "react",
    }));

    expect(buildStackFacets(rows)).toEqual([
      { value: "react", label: "React", count: 50_001 },
    ]);
  });

  it("formata contagens agregadas pelo banco sem truncar valores acima de 50 mil", () => {
    expect(buildStackFacetsFromCounts([{ value: "react", count: "50001" }])).toEqual([
      { value: "react", label: "React", count: 50_001 },
    ]);
  });

  it("normaliza tags históricas de forma idempotente preservando desconhecidas e deduplicando colisões", () => {
    const legacy = [
      " ReactJS ",
      "react.js",
      "react",
      "Node.js",
      "node",
      "C#",
      "c-sharp",
      ".NET",
      "dot-net",
      "ts",
      "js",
      "k8s",
      "golang",
      "Go Lang",
      "postgres",
      "Spring Boot",
      "SQL Server",
      "asp.net",
      "ASP.NET Core",
      "objective-c",
      "Drizzle",
      "ETL",
      "Full-time",
      "C++",
      "Go to",
      "   ",
    ];

    const normalized = normalizeHistoricalStackTags(legacy);
    expect(normalized).toEqual([
      "react",
      "nodejs",
      "csharp",
      "dotnet",
      "typescript",
      "javascript",
      "kubernetes",
      "go",
      "postgresql",
      "spring",
      "sqlserver",
      "aspnet",
      "aspnetcore",
      "objectivec",
      "Drizzle",
      "ETL",
      "Full-time",
      "C++",
      "Go to",
    ]);

    expect(normalizeHistoricalStackTags(normalized)).toEqual(normalized);
    expect(normalizeHistoricalStackTags(null)).toEqual([]);
    expect(normalizeHistoricalStackTags([])).toEqual([]);
  });

  it("canonicaliza stackTags no DTO mantendo tags desconhecidas e formata labels de exibição", () => {
    const now = new Date("2026-12-07T12:00:00.000Z");
    const { summary } = mapJobRowToSummaryDto(
      {
        id: "00000000-0000-4000-8000-000000000010",
        title: "Pessoa Desenvolvedora Full Stack",
        company: "Empresa Teste",
        stack_tags: ["ReactJS", "react", "Next.js", "C#", "Drizzle", "Full-time"],
        contract_type: "clt",
        work_mode: "remote",
        seniority: "mid",
        location: "São Paulo, SP",
        country: "BR",
        eligible_countries: ["BR"],
        salary_min: null,
        salary_max: null,
        currency: null,
        salary_period: "unknown",
        published_at: now,
        expires_at: null,
        is_active: true,
        source_id: "00000000-0000-4000-8000-000000000020",
        source_key: "gupy",
        job_canonical_url: "https://example.com/jobs/1",
        listing_canonical_url: "https://example.com/jobs/1",
        listing_application_url: "https://example.com/jobs/1",
        listing_attribution_text: "Gupy",
        listing_attribution_url: "https://example.com",
        listing_link_rel_policy: "noopener_noreferrer",
        action_saved_at: null,
        action_apply_clicked_at: null,
        action_status: null,
        action_status_updated_at: null,
        action_archived_at: null,
      },
      now
    );

    expect(summary.stackTags).toEqual([
      "react",
      "nextjs",
      "csharp",
      "Drizzle",
      "Full-time",
    ]);
    expect(summary.stackTags.map(technologyTagLabel)).toEqual([
      "React",
      "Next.js",
      "C#",
      "Drizzle",
      "Full-Time",
    ]);
  });
});
