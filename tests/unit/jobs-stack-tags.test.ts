import { describe, expect, it } from "vitest";
import {
  buildStackFacets,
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
});
