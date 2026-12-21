import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE, type ProfileInput } from "@/services/profile/schemas";
import { generateResumeMarkdown } from "@/services/documents/resume";
import { generateCoverLetterMarkdown } from "@/services/documents/cover-letter";
import type { DocumentJobContext } from "@/services/documents/matching";

const SAMPLE_PROFILE: ProfileInput = {
  headline: "Senior Backend Engineer",
  summary: "8 anos construindo APIs em TypeScript e PostgreSQL.",
  location: "São Paulo, SP",
  links: {
    github: "https://github.com/dev-real",
  },
  skills: [
    { name: "TypeScript", years: 6 },
    { name: "PostgreSQL", years: 5 },
    { name: "Go", years: 2 },
    { name: "Docker", years: 4 },
  ],
  languages: [{ name: "Português", level: "Nativo" }],
  experiences: [
    {
      company: "Empresa Real Ltda",
      role: "Tech Lead",
      startDate: "2022-01",
      endDate: null,
      current: true,
      description: "Arquitetura de microsserviços.",
      bullets: ["Reduzi latência p95 em 40%."],
    },
  ],
  education: [
    {
      institution: "USP",
      degree: "Bacharelado",
      field: "Ciência da Computação",
      startDate: "2014",
      endDate: "2018",
    },
  ],
  projects: [
    {
      name: "OpenRouterBR",
      url: "https://github.com/dev-real/openrouter",
      description: "Biblioteca de roteamento leve.",
      highlights: ["Zero dependências externas."],
    },
  ],
  certifications: [
    {
      name: "AWS Solutions Architect",
      issuer: "Amazon",
      year: "2024",
    },
  ],
};

const SAMPLE_JOB: DocumentJobContext = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  title: "Senior TypeScript Backend Engineer",
  company: "VagaTech",
  descriptionText: "Buscamos experiência sólida com TypeScript, PostgreSQL e Google Cloud.",
  stackTags: ["typescript", "postgresql"],
  workMode: "remote",
  location: "Remoto",
};

describe("T3: geração determinística de currículo e carta sem inventar fatos", () => {
  it("currículo destaca skills que casam com a vaga e preserva apenas fatos do perfil", () => {
    const out = generateResumeMarkdown({
      profile: SAMPLE_PROFILE,
      userName: "Maria Silva",
      job: SAMPLE_JOB,
      locale: "pt-BR",
    });

    expect(out.title).toContain("Senior TypeScript Backend Engineer");
    expect(out.title).toContain("VagaTech");
    expect(out.matchedSkills).toEqual(["TypeScript", "PostgreSQL"]);
    expect(out.matchedSkills).not.toContain("Go"); // "Google Cloud" não deve casar com "Go"

    expect(out.content).toContain("# Maria Silva");
    expect(out.content).toContain("## Skills em destaque para a vaga");
    expect(out.content).toContain("**TypeScript** (6 anos)");
    expect(out.content).toContain("**PostgreSQL** (5 anos)");
    expect(out.content).toContain("## Outras skills");
    expect(out.content).toContain("Go (2 anos)");
    expect(out.content).toContain("Tech Lead — Empresa Real Ltda");
    expect(out.content).toContain("Reduzi latência p95 em 40%.");
    expect(out.content).toContain("OpenRouterBR");
    expect(out.content).toContain("AWS Solutions Architect");
  });

  it("carta de apresentação em pt-BR e en usa apenas fatos reais do perfil", () => {
    const pt = generateCoverLetterMarkdown({
      profile: SAMPLE_PROFILE,
      userName: "Maria Silva",
      job: SAMPLE_JOB,
      locale: "pt-BR",
    });

    expect(pt.content).toContain("Olá, equipe da VagaTech,");
    expect(pt.content).toContain("**TypeScript**, **PostgreSQL**");
    expect(pt.content).toContain("Empresa Real Ltda");
    expect(pt.content).toContain("**Maria Silva**");

    const en = generateCoverLetterMarkdown({
      profile: SAMPLE_PROFILE,
      userName: "Maria Silva",
      job: SAMPLE_JOB,
      locale: "en",
    });

    expect(en.title).toContain("Cover Letter — Senior TypeScript Backend Engineer");
    expect(en.content).toContain("Dear VagaTech team,");
    expect(en.content).toContain("**TypeScript**, **PostgreSQL**");
    expect(en.content).toContain("Sincerely,");
  });

  it("perfil vazio não inventa experiências, skills, empresas ou formação", () => {
    const resume = generateResumeMarkdown({
      profile: EMPTY_PROFILE,
      userName: "João Sem Perfil",
      job: SAMPLE_JOB,
      locale: "pt-BR",
    });

    expect(resume.matchedSkills).toEqual([]);
    expect(resume.content).toContain("# João Sem Perfil");
    expect(resume.content).not.toContain("## Experiência");
    expect(resume.content).not.toContain("## Skills");
    expect(resume.content).not.toContain("## Formação");
    expect(resume.content).not.toContain("## Projetos");
    expect(resume.content).not.toContain("## Certificações");

    const letter = generateCoverLetterMarkdown({
      profile: EMPTY_PROFILE,
      userName: "João Sem Perfil",
      job: SAMPLE_JOB,
      locale: "pt-BR",
    });

    expect(letter.matchedSkills).toEqual([]);
    expect(letter.content).toContain("**João Sem Perfil**");
    expect(letter.content).not.toContain("experiência mais recente");
  });
});
