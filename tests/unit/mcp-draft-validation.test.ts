import { describe, expect, it } from "vitest";
import { ValidationError } from "@/lib/errors";
import {
  assertDraftMatchesProfileFacts,
  validateDraftFacts,
} from "@/services/mcp/draft-validation";
import { EMPTY_PROFILE, type ProfileInput } from "@/services/profile/schemas";

const SAMPLE_PROFILE: ProfileInput = {
  ...EMPTY_PROFILE,
  headline: "Senior Backend Engineer",
  summary: "Engenheiro de software com foco em TypeScript, Node.js e PostgreSQL.",
  location: "São Paulo, Brasil",
  skills: [
    { name: "TypeScript", years: 5 },
    { name: "Node.js", years: 5 },
    { name: "PostgreSQL", years: 4 },
    { name: "Docker", years: 3 },
  ],
  experiences: [
    {
      company: "Acme Sistemas",
      role: "Senior Backend Engineer",
      startDate: "2022-01",
      endDate: null,
      current: true,
      description: "APIs REST em TypeScript e PostgreSQL.",
      bullets: ["Reduzi latência p95 em 40%."],
    },
    {
      company: "Beta Tech",
      role: "Desenvolvedor Pleno",
      startDate: "2019-06",
      endDate: "2021-12",
      current: false,
      description: "Microsserviços em Node.js e Docker.",
      bullets: [],
    },
  ],
  education: [
    {
      institution: "USP",
      degree: "Bacharelado em Ciência da Computação",
      field: "Computação",
      startDate: "2015",
      endDate: "2018",
    },
  ],
};

describe("MCP save_draft fact validation", () => {
  it("rejeita perfil vazio com ValidationError claro", () => {
    expect(() =>
      assertDraftMatchesProfileFacts(EMPTY_PROFILE, "Tenho experiência em TypeScript.")
    ).toThrow(ValidationError);
  });

  it("aceita rascunho que cita apenas skills, empresas e cargos do perfil", () => {
    const content = [
      "# Currículo",
      "Atuei como Senior Backend Engineer na Acme Sistemas usando **TypeScript**, Node.js e PostgreSQL.",
      "- **Desenvolvedor Pleno** — Beta Tech",
      "Formado na USP.",
    ].join("\n");

    const result = validateDraftFacts(SAMPLE_PROFILE, content);
    expect(result).toEqual({
      valid: true,
      unverifiedSkills: [],
      unverifiedCompanies: [],
      unverifiedRoles: [],
    });
    expect(() =>
      assertDraftMatchesProfileFacts(SAMPLE_PROFILE, content)
    ).not.toThrow();
  });

  it("aceita carta de apresentação mencionando a empresa e título da vaga alvo", () => {
    const content = [
      "Olá, equipe da NovaCorp,",
      "Tenho interesse na vaga. Trabalhei na Acme Sistemas como Senior Backend Engineer usando TypeScript e Docker.",
      "Cargo: Staff Platform Engineer",
    ].join("\n");

    const result = validateDraftFacts(SAMPLE_PROFILE, content, {
      title: "Staff Platform Engineer",
      company: "NovaCorp",
    });
    expect(result.valid).toBe(true);
  });

  it("rejeita rascunho que cita skill ausente do perfil", () => {
    const content =
      "Tenho sólida experiência com Kubernetes, Rust e TypeScript na Acme Sistemas.";

    const result = validateDraftFacts(SAMPLE_PROFILE, content);
    expect(result.valid).toBe(false);
    expect(result.unverifiedSkills).toEqual(["Kubernetes", "Rust"]);

    expect(() =>
      assertDraftMatchesProfileFacts(SAMPLE_PROFILE, content)
    ).toThrow(/Kubernetes, Rust/);
  });

  it("rejeita rascunho que cita empresa ausente do perfil (inclusive se for a vaga alvo em contexto de experiência passada)", () => {
    const content =
      "Trabalhei na Google e na NovaCorp desenvolvendo serviços em TypeScript.";

    const result = validateDraftFacts(SAMPLE_PROFILE, content, {
      title: "Backend Engineer",
      company: "NovaCorp",
    });
    expect(result.valid).toBe(false);
    expect(result.unverifiedCompanies).toContain("Google");
    expect(result.unverifiedCompanies).toContain("NovaCorp");
  });

  it("rejeita empresa inventada em cabeçalho estruturado de currículo", () => {
    const content = "- **Senior Backend Engineer** — FakeCorp\nEmpresa: OutraEmpresa";

    const result = validateDraftFacts(SAMPLE_PROFILE, content);
    expect(result.valid).toBe(false);
    expect(result.unverifiedCompanies).toEqual(
      expect.arrayContaining(["FakeCorp", "OutraEmpresa"])
    );
  });

  it("rejeita cargo inventado em afirmação de experiência ou rótulo Cargo:", () => {
    const content = "Worked as Principal Architect at Acme Sistemas.\nCargo: CTO";

    const result = validateDraftFacts(SAMPLE_PROFILE, content);
    expect(result.valid).toBe(false);
    expect(result.unverifiedRoles).toContain("Principal Architect");
    expect(result.unverifiedRoles).toContain("CTO");
  });

  it("não confunde localização do perfil com empresa não verificada", () => {
    const content = "Trabalhei em São Paulo usando TypeScript na Acme Sistemas.";

    const result = validateDraftFacts(SAMPLE_PROFILE, content);
    expect(result.valid).toBe(true);
  });
});
