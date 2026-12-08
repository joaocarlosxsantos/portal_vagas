import { describe, expect, it } from "vitest";
import { TIER1_JOB_SOURCE_KEYS } from "@/db/contracts";
import { formatJobSourceLabel } from "@/db/repositories/sources";
import { ValidationError } from "@/lib/errors";
import {
  expandCanonicalTagToDbVariants,
  normalizeStackTag,
  parseDemoJobsQuery,
  parseJobsSearchQuery,
  parseSearchTextWithAliases,
  parseUserJobActionsQuery,
  patchJobStatusBodySchema,
  postApplyClickBodySchema,
  putSavedJobBodySchema,
} from "@/services/jobs/schemas";

describe("jobs query schemas and alias parsing", () => {
  it("normaliza stacks e distingue csharp de dotnet", () => {
    expect(normalizeStackTag("C#")).toBe("csharp");
    expect(normalizeStackTag(".NET")).toBe("dotnet");
    expect(normalizeStackTag("Node.js")).toBe("nodejs");
    expect(normalizeStackTag("Next.js")).toBe("nextjs");
    expect(normalizeStackTag("PostgreSQL")).toBe("postgresql");
    expect(expandCanonicalTagToDbVariants("aspnet")).toContain("ASP.NET");
    expect(expandCanonicalTagToDbVariants("aspnetcore")).toContain("ASP.NET Core");
    expect(expandCanonicalTagToDbVariants("typescript")).toContain("ts");
    expect(expandCanonicalTagToDbVariants("javascript")).toContain("js");
    expect(expandCanonicalTagToDbVariants("go")).toContain("Go Lang");
    expect(expandCanonicalTagToDbVariants("spring")).toContain("springboot");
    expect(expandCanonicalTagToDbVariants("dotnet")).toContain("dot-net");
  });

  it("extrai C# e .NET sem degradar para 'c'/'net' e rejeita operadores ambíguos", () => {
    expect(parseSearchTextWithAliases("C#")).toEqual({
      rawQuery: "C#",
      aliasCanonicalTags: ["csharp"],
      textQuery: "",
    });

    expect(parseSearchTextWithAliases(".NET Sênior Remoto")).toEqual({
      rawQuery: ".NET Sênior Remoto",
      aliasCanonicalTags: ["dotnet"],
      textQuery: "Sênior Remoto",
    });

    expect(() => parseSearchTextWithAliases("C# OR Java")).toThrow(ValidationError);
    expect(() => parseSearchTextWithAliases(".NET -estágio")).toThrow(
      ValidationError
    );
    expect(() => parseSearchTextWithAliases('"C# sênior"')).toThrow(
      ValidationError
    );
  });

  it("rejeita parâmetros desconhecidos, escalares repetidos, mais de 10 itens e NUL byte", () => {
    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("unknown_param=1"))
    ).toThrow(ValidationError);

    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("q=react&q=node"))
    ).toThrow(ValidationError);

    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("sort=newest&sort=salary_desc"))
    ).toThrow(ValidationError);

    const tooManyStacks = Array.from({ length: 11 }, (_, i) => `stack=tag${i}`).join(
      "&"
    );
    expect(() => parseJobsSearchQuery(new URLSearchParams(tooManyStacks))).toThrow(
      ValidationError
    );

    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("q=react%00evil"))
    ).toThrow(ValidationError);
  });

  it("deduplica, normaliza e ordena filtros array e degrada relevance sem texto para newest", () => {
    const parsed = parseJobsSearchQuery(
      new URLSearchParams(
        "stack=.NET&stack=C%23&stack=dotnet&work_mode=remote&work_mode=hybrid&sort=relevance"
      )
    );

    expect(parsed.stack).toEqual(["csharp", "dotnet"]);
    expect(parsed.workModes).toEqual(["hybrid", "remote"]);
    expect(parsed.sort).toBe("relevance");
    expect(parsed.effectiveSort).toBe("newest");
  });

  it("aceita variantes de alias de stack em ?stack= (asp.net, objective-c, go lang, legados) e preserva ambiguidades C/C++ e Go to", () => {
    expect(normalizeStackTag("asp.net")).toBe("aspnet");
    expect(normalizeStackTag("ASP.NET Core")).toBe("aspnetcore");
    expect(normalizeStackTag("aspnet core")).toBe("aspnetcore");
    expect(normalizeStackTag("objective-c")).toBe("objectivec");
    expect(normalizeStackTag("Go Lang")).toBe("go");
    expect(normalizeStackTag("C++")).toBe("c++");
    expect(() => normalizeStackTag("Go to")).toThrow(ValidationError);

    const parsedNewAliases = parseJobsSearchQuery(
      new URLSearchParams(
        "stack=asp.net&stack=ASP.NET%20Core&stack=aspnet%20core&stack=objective-c&stack=go%20lang&stack=go"
      )
    );
    expect(parsedNewAliases.stack).toEqual([
      "aspnet",
      "aspnetcore",
      "go",
      "objectivec",
    ]);

    const parsedLegacyAndCpp = parseJobsSearchQuery(
      new URLSearchParams(
        "stack=C%2B%2B&stack=c&stack=k8s&stack=ts&stack=js&stack=sql%20server&stack=springboot"
      )
    );
    expect(parsedLegacyAndCpp.stack).toEqual([
      "c",
      "c++",
      "javascript",
      "kubernetes",
      "spring",
      "sqlserver",
      "typescript",
    ]);

    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("stack=Go%20to"))
    ).toThrow(ValidationError);

    const parsedDemo = parseDemoJobsQuery(
      new URLSearchParams("stack=asp.net&stack=objective-c&stack=go%20lang")
    );
    expect(parsedDemo.stack).toEqual(["aspnet", "go", "objectivec"]);
  });

  it("exige currency e salary_period para filtro numérico ou sort=salary_desc", () => {
    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("salary_min=5000"))
    ).toThrow(ValidationError);

    expect(() =>
      parseJobsSearchQuery(new URLSearchParams("sort=salary_desc&currency=BRL"))
    ).toThrow(ValidationError);

    expect(() =>
      parseJobsSearchQuery(
        new URLSearchParams(
          "salary_min=10000&salary_max=5000&currency=BRL&salary_period=month"
        )
      )
    ).toThrow(ValidationError);

    expect(() =>
      parseJobsSearchQuery(
        new URLSearchParams(
          "has_salary=false&salary_min=5000&currency=BRL&salary_period=month"
        )
      )
    ).toThrow(ValidationError);

    const validSalary = parseJobsSearchQuery(
      new URLSearchParams(
        "salary_min=5000&salary_max=9000.5&currency=brl&salary_period=month&sort=salary_desc"
      )
    );
    expect(validSalary.salaryMin).toBe("5000.00");
    expect(validSalary.salaryMax).toBe("9000.50");
    expect(validSalary.currency).toBe("BRL");
    expect(validSalary.salaryPeriod).toBe("month");
    expect(validSalary.effectiveSort).toBe("salary_desc");
  });

  it("valida queries de /demo/jobs e /me/job-actions e rejeita campos extras no body das mutações", () => {
    expect(() =>
      parseDemoJobsQuery(new URLSearchParams("cursor=abc"))
    ).toThrow(ValidationError);
    expect(() =>
      parseDemoJobsQuery(new URLSearchParams("userId=123"))
    ).toThrow(ValidationError);

    const actionsQuery = parseUserJobActionsQuery(
      new URLSearchParams("kind=saved&status=applied&limit=10")
    );
    expect(actionsQuery).toEqual({
      kind: "saved",
      status: "applied",
      q: null,
      limit: 10,
      cursor: null,
    });

    expect(
      putSavedJobBodySchema.safeParse({ saved: true, userId: "fake" }).success
    ).toBe(false);
    expect(
      postApplyClickBodySchema.safeParse({ url: "https://evil.com" }).success
    ).toBe(false);
    expect(
      patchJobStatusBodySchema.safeParse({ status: "applied", extra: 1 }).success
    ).toBe(false);
  });

  it("mapeia labels amigáveis para todas as 13 fontes Tier 1 incluindo github-issues-br", () => {
    expect(formatJobSourceLabel("github-issues-br")).toBe("GitHub Issues BR");
    expect(formatJobSourceLabel("freehire")).toBe("FreeHire");
    expect(formatJobSourceLabel("inhire")).toBe("InHire");
    expect(formatJobSourceLabel("jobicy")).toBe("Jobicy");
    expect(formatJobSourceLabel("geekhunter")).toBe("GeekHunter");

    for (const key of TIER1_JOB_SOURCE_KEYS) {
      const label = formatJobSourceLabel(key);
      expect(label).not.toBe(key);
      expect(label.length).toBeGreaterThan(2);
    }
  });
});
