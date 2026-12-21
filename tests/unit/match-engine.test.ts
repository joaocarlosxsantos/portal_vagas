import { describe, expect, it } from "vitest";
import { EMPTY_PROFILE, type ProfileInput } from "@/services/profile/schemas";
import {
  matchJobToProfile,
  normalizeMatchTerm,
  type MatchJobInput,
} from "@/services/match/engine";

function makeProfile(overrides: Partial<ProfileInput> = {}): ProfileInput {
  return {
    ...EMPTY_PROFILE,
    ...overrides,
  };
}

function makeJob(overrides: Partial<MatchJobInput> = {}): MatchJobInput {
  return {
    title: "Desenvolvedor Backend TypeScript",
    descriptionText:
      "Buscamos pessoa desenvolvedora para atuar com Node.js, TypeScript e PostgreSQL em arquitetura de microsserviços.",
    stackTags: ["TypeScript", "Node.js", "PostgreSQL"],
    seniority: "senior",
    source: { key: "gupy" },
    ...overrides,
  };
}

describe("normalizeMatchTerm", () => {
  it("normaliza acentos, caixa e sinônimos básicos", () => {
    expect(normalizeMatchTerm("  JS ")).toBe("javascript");
    expect(normalizeMatchTerm("JavaScript")).toBe("javascript");
    expect(normalizeMatchTerm("TS")).toBe("typescript");
    expect(normalizeMatchTerm("TypeScript")).toBe("typescript");
    expect(normalizeMatchTerm("Node")).toBe("nodejs");
    expect(normalizeMatchTerm("Node.js")).toBe("nodejs");
    expect(normalizeMatchTerm("Atenção")).toBe("atencao");
    expect(normalizeMatchTerm("São Paulo")).toBe("sao paulo");
    expect(normalizeMatchTerm("k8s")).toBe("kubernetes");
    expect(normalizeMatchTerm("Postgres")).toBe("postgresql");
  });
});

describe("matchJobToProfile", () => {
  it("retorna score null com dica quando o perfil está vazio", () => {
    const result = matchJobToProfile(EMPTY_PROFILE, makeJob());

    expect(result.isProfileEmpty).toBe(true);
    expect(result.score).toBeNull();
    expect(result.emptyProfileHint).toBeTruthy();
    expect(result.matchedSkills).toEqual([]);
    expect(result.missingSkills).toEqual([
      "TypeScript",
      "Node.js",
      "PostgreSQL",
    ]);
    expect(result.factors).toEqual([]);
  });

  it("é determinístico para as mesmas entradas", () => {
    const profile = makeProfile({
      headline: "Senior Backend Engineer",
      skills: [
        { name: "ts", years: 5 },
        { name: "node", years: 4 },
      ],
      languages: [{ name: "Português", level: "Nativo" }],
    });
    const job = makeJob();

    const first = matchJobToProfile(profile, job);
    const second = matchJobToProfile(profile, job);

    expect(first).toEqual(second);
  });

  it("casa sinônimos (js=javascript, ts=typescript, node=nodejs) e calcula score alto", () => {
    const profile = makeProfile({
      headline: "Desenvolvedor Senior",
      skills: [
        { name: "ts", years: 6 },
        { name: "node", years: 5 },
        { name: "postgres", years: 4 },
        { name: "js", years: 6 },
      ],
      languages: [{ name: "Português", level: "Nativo" }],
    });
    const job = makeJob({
      stackTags: ["TypeScript", "Node.js", "PostgreSQL", "JavaScript"],
      seniority: "senior",
    });

    const result = matchJobToProfile(profile, job);

    expect(result.isProfileEmpty).toBe(false);
    expect(result.score).toBe(100);
    expect(result.matchedSkills).toEqual([
      "TypeScript",
      "Node.js",
      "PostgreSQL",
      "JavaScript",
    ]);
    expect(result.missingSkills).toEqual([]);
    expect(result.gaps).toEqual([]);
    expect(result.seniority.compatible).toBe(true);
    expect(result.language.compatible).toBe(true);
    expect(result.factors).toHaveLength(3);
  });

  it("identifica lacunas de skills, senioridade e idioma", () => {
    const profile = makeProfile({
      headline: "Desenvolvedor Júnior",
      skills: [{ name: "React", years: 1 }],
      languages: [{ name: "Português", level: "Nativo" }],
      experiences: [
        {
          company: "Startup",
          role: "Junior Frontend Developer",
          startDate: "2024-01",
          endDate: null,
          current: true,
          description: "",
          bullets: [],
        },
      ],
    });
    const job = makeJob({
      title: "Senior Fullstack Engineer",
      descriptionText:
        "We are looking for a senior engineer with React, TypeScript, and Docker experience to work with our global team.",
      stackTags: ["React", "TypeScript", "Docker"],
      seniority: "senior",
      source: { key: "remoteok" },
    });

    const result = matchJobToProfile(profile, job);

    expect(result.isProfileEmpty).toBe(false);
    expect(result.score).not.toBeNull();
    expect(result.score!).toBeLessThan(50);
    expect(result.matchedSkills).toEqual(["React"]);
    expect(result.missingSkills).toEqual(["TypeScript", "Docker"]);
    expect(result.seniority.job).toBe("senior");
    expect(result.seniority.profile).toBe("junior");
    expect(result.seniority.compatible).toBe(false);
    expect(result.language.job).toBe("en");
    expect(result.language.compatible).toBe(false);
    expect(result.gaps.map((g) => g.type)).toEqual([
      "skill",
      "skill",
      "seniority",
      "language",
    ]);
  });

  it("lida com vaga sem descrição e sem stackTags sem quebrar nem dar 100%", () => {
    const profile = makeProfile({
      headline: "Engenheiro de Software Pleno",
      skills: [{ name: "Python", years: 3 }],
      languages: [{ name: "Português", level: "Nativo" }],
    });
    const job = makeJob({
      title: "Software Engineer",
      descriptionText: "",
      stackTags: [],
      seniority: "unknown",
      source: { key: "unknown" },
    });

    const result = matchJobToProfile(profile, job);

    expect(result.isProfileEmpty).toBe(false);
    expect(result.score).not.toBeNull();
    expect(result.score!).toBeGreaterThanOrEqual(0);
    expect(result.score!).toBeLessThan(100);
    expect(result.matchedSkills).toEqual([]);
    expect(result.missingSkills).toEqual([]);
    expect(result.factors.find((f) => f.key === "skills")?.status).toBe(
      "unknown"
    );
  });

  it("reconhece acentos em idiomas (Inglês/English, Português/Portuguese)", () => {
    const profile = makeProfile({
      headline: "Backend Engineer",
      skills: [{ name: "Go", years: 4 }],
      languages: [{ name: "Inglês", level: "Avançado" }],
    });
    const job = makeJob({
      title: "Senior Go Engineer",
      descriptionText:
        "You will work with our international team building Go services.",
      stackTags: ["Go"],
      seniority: "mid",
      source: { key: "remoteok" },
    });

    const result = matchJobToProfile(profile, job);
    expect(result.language.job).toBe("en");
    expect(result.language.compatible).toBe(true);
  });
});
