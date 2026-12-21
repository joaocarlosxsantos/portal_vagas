import { describe, expect, it } from "vitest";
import { profileInputSchema } from "@/services/profile/schemas";
import { parseProfileText } from "@/services/profile/parser";

describe("parseProfileText", () => {
  it("extrai seções em Markdown pt-BR/en, links https e ignora URLs inseguras", () => {
    const markdown = `
Senior Full-Stack Engineer
São Paulo, BR
https://www.linkedin.com/in/joaodev
https://github.com/joaodev
http://insecure.example/nope
javascript:alert(1)

## Resumo
Engenheiro de software com 8 anos de experiência em TypeScript, Node.js e Postgres.

## Skills
- TypeScript (6 anos)
- PostgreSQL - 5 years
- React, Next.js

## Idiomas
- Português - Nativo
- Inglês (Avançado)

## Experiência
### Tech Lead @ Acme Corp (2022 - Atual)
Liderança técnica de plataforma de pagamentos.
- Reduziu latência p95 em 35%
- Implementou RLS no Postgres 18

### Backend Developer - Beta Ltda (2019 - 2022)
- Construiu APIs REST em Node.js

## Formação
- Bacharelado em Ciência da Computação - USP (2015 - 2019)

## Projetos
### RadarDev (https://radardev.example)
Portal de vagas para devs.
- Busca full-text com Postgres

## Certificações
- AWS Solutions Architect - Amazon (2024)
`;

    const parsed = parseProfileText(markdown);
    const validated = profileInputSchema.safeParse(parsed);
    expect(validated.success).toBe(true);

    expect(parsed.headline).toBe("Senior Full-Stack Engineer");
    expect(parsed.location).toBe("São Paulo, BR");
    expect(parsed.links).toEqual({
      linkedin: "https://www.linkedin.com/in/joaodev",
      github: "https://github.com/joaodev",
    });
    expect(parsed.summary).toContain("8 anos de experiência");
    expect(parsed.skills).toEqual([
      { name: "TypeScript", years: 6 },
      { name: "PostgreSQL", years: 5 },
      { name: "React", years: null },
      { name: "Next.js", years: null },
    ]);
    expect(parsed.languages).toEqual([
      { name: "Português", level: "Nativo" },
      { name: "Inglês", level: "Avançado" },
    ]);
    expect(parsed.experiences).toHaveLength(2);
    expect(parsed.experiences[0]).toMatchObject({
      role: "Tech Lead",
      company: "Acme Corp",
      startDate: "2022",
      current: true,
      bullets: [
        "Reduziu latência p95 em 35%",
        "Implementou RLS no Postgres 18",
      ],
    });
    expect(parsed.education).toHaveLength(1);
    expect(parsed.education[0]?.institution).toBe("USP");
    expect(parsed.projects).toHaveLength(1);
    expect(parsed.projects[0]?.url).toBe("https://radardev.example");
    expect(parsed.certifications).toHaveLength(1);
    expect(parsed.certifications[0]).toMatchObject({
      name: "AWS Solutions Architect",
      issuer: "Amazon",
      year: "2024",
    });
  });

  it("lida com texto vazio ou desestruturado sem lançar exceção", () => {
    expect(parseProfileText("")).toMatchObject({
      headline: "",
      summary: "",
      skills: [],
      experiences: [],
    });

    const plain = parseProfileText("Desenvolvedor Python com foco em dados.");
    expect(plain.headline).toBe("Desenvolvedor Python com foco em dados.");
    expect(profileInputSchema.safeParse(plain).success).toBe(true);
  });
});
