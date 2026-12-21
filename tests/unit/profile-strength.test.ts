import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/services/profile/schemas";
import { computeProfileStrength } from "@/services/profile/strength";

describe("computeProfileStrength", () => {
  it("retorna 0% para perfil vazio", () => {
    const result = computeProfileStrength(EMPTY_PROFILE);
    expect(result.score).toBe(0);
    expect(result.level).toBe("empty");
    expect(result.checks).toEqual({
      summary: false,
      skills: false,
      experience: false,
    });
  });

  it("conta apenas o que importa (resumo, skills, 1+ experiência) e ignora campos acessórios", () => {
    const onlyAccessories = computeProfileStrength({
      ...EMPTY_PROFILE,
      headline: "Senior Backend Engineer",
      location: "São Paulo",
      links: { github: "https://github.com/dev" },
      certifications: [{ name: "AWS SAA", issuer: "AWS", year: "2025" }],
    });
    expect(onlyAccessories.score).toBe(0);

    const partial = computeProfileStrength({
      ...EMPTY_PROFILE,
      summary: "Desenvolvedor backend focado em Node.js e PostgreSQL.",
      skills: [{ name: "TypeScript", years: 5 }],
    });
    expect(partial.score).toBe(67);
    expect(partial.level).toBe("fair");
    expect(partial.checks).toEqual({
      summary: true,
      skills: true,
      experience: false,
    });

    const full = computeProfileStrength({
      ...EMPTY_PROFILE,
      summary: "Desenvolvedor backend focado em Node.js e PostgreSQL.",
      skills: [{ name: "TypeScript", years: 5 }],
      experiences: [
        {
          company: "Acme",
          role: "Senior Engineer",
          startDate: "2022-01",
          endDate: null,
          current: true,
          description: "APIs distribuídas.",
          bullets: ["Reduziu latência em 40%"],
        },
      ],
    });
    expect(full.score).toBe(100);
    expect(full.level).toBe("strong");
    expect(full.checks).toEqual({
      summary: true,
      skills: true,
      experience: true,
    });
  });
});
