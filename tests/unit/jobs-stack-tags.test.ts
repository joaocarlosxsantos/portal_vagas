import { describe, expect, it } from "vitest";
import {
  buildStackFacets,
  buildStackFacetsFromCounts,
  canonicalizeTechnologyTag,
  extractTechnologyTags,
} from "@/services/jobs/stack-tags";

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
});
