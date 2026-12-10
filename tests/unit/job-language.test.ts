import { describe, expect, it } from "vitest";
import {
  detectJobLanguage,
  resolveJobLanguage,
  SOURCE_DEFAULT_LANGUAGE,
} from "@/lib/job-language";

describe("detectJobLanguage", () => {
  it("detecta português em título e descrição", () => {
    expect(
      detectJobLanguage(
        "Vaga para Desenvolvedor Backend Pleno com experiência em Node.js. Você vai atuar com nossa equipe."
      )
    ).toBe("pt");
    expect(detectJobLanguage("Desenvolvedor Full Stack Pleno")).toBe("pt");
  });

  it("detecta inglês em título e descrição", () => {
    expect(
      detectJobLanguage(
        "Senior Software Engineer — You will work with our team to build scalable services for the company."
      )
    ).toBe("en");
    expect(detectJobLanguage("Senior Software Engineer")).toBe("en");
  });

  it("retorna unknown para texto vazio, muito curto ou sem sinal", () => {
    expect(detectJobLanguage("")).toBe("unknown");
    expect(detectJobLanguage("   \n\t  ")).toBe("unknown");
    expect(detectJobLanguage("React")).toBe("unknown");
    expect(detectJobLanguage("C# .NET SQL")).toBe("unknown");
    expect(detectJobLanguage("12345 !!!")).toBe("unknown");
  });

  it("retorna unknown para texto misto equilibrado entre pt e en", () => {
    expect(
      detectJobLanguage(
        "Vaga para trabalhar with our team in the company com você e conhecimento"
      )
    ).toBe("unknown");
  });
});

describe("resolveJobLanguage", () => {
  it("usa fallback da fonte quando o título/descrição dá unknown", () => {
    expect(SOURCE_DEFAULT_LANGUAGE.remoteok).toBe("en");
    expect(SOURCE_DEFAULT_LANGUAGE.gupy).toBe("pt");

    expect(
      resolveJobLanguage({
        title: "Full Stack Engineer (React/Node)",
        sourceKey: "remoteok",
      })
    ).toBe("en");

    expect(
      resolveJobLanguage({
        title: "Staff Engineer, Platform",
        sourceKey: "jobicy",
      })
    ).toBe("en");

    expect(
      resolveJobLanguage({
        title: "Backend Node.js",
        sourceKey: "gupy",
      })
    ).toBe("pt");
  });

  it("prioriza detecção do título/descrição sobre o fallback da fonte", () => {
    expect(
      resolveJobLanguage({
        title: "Desenvolvedor Backend Pleno",
        sourceKey: "jobgether",
      })
    ).toBe("pt");
  });

  it("retorna unknown quando a fonte é desconhecida e não há sinal no texto", () => {
    expect(
      resolveJobLanguage({
        title: "C# .NET SQL",
        sourceKey: "unknown-source",
      })
    ).toBe("unknown");

    expect(
      resolveJobLanguage({
        title: "C# .NET SQL",
      })
    ).toBe("unknown");
  });
});
