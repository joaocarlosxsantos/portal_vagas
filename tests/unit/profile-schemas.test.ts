import { describe, expect, it } from "vitest";
import {
  EMPTY_PROFILE,
  MAX_PROFILE_PAYLOAD_BYTES,
  PROFILE_LIMITS,
  isStrictHttpsUrl,
  profileInputSchema,
} from "@/services/profile/schemas";

describe("profile schemas and limits", () => {
  it("aceita perfil vazio normalizado com defaults", () => {
    const parsed = profileInputSchema.parse({});
    expect(parsed).toEqual(EMPTY_PROFILE);
  });

  it("rejeita URLs não-https e aceita https válido em links e projetos", () => {
    expect(isStrictHttpsUrl("https://github.com/dev")).toBe(true);
    expect(isStrictHttpsUrl("http://github.com/dev")).toBe(false);
    expect(isStrictHttpsUrl("javascript:alert(1)")).toBe(false);
    expect(isStrictHttpsUrl("data:text/html,hi")).toBe(false);
    expect(isStrictHttpsUrl("https://evil.com/a b")).toBe(false);

    const valid = profileInputSchema.safeParse({
      links: {
        linkedin: "https://www.linkedin.com/in/dev",
        github: "https://github.com/dev",
        website: "",
      },
      projects: [
        {
          name: "RadarDev",
          url: "https://radardev.example",
          description: "Portal de vagas",
          highlights: ["Next.js 16"],
        },
      ],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.links.website).toBeUndefined();
    }

    const badLink = profileInputSchema.safeParse({
      links: { github: "http://github.com/dev" },
    });
    expect(badLink.success).toBe(false);

    const badProjectUrl = profileInputSchema.safeParse({
      projects: [{ name: "X", url: "javascript:alert(1)" }],
    });
    expect(badProjectUrl.success).toBe(false);
  });

  it("rejeita campos extras (.strict) e respeita limites de tamanho por campo e 100 KB total", () => {
    const extraField = profileInputSchema.safeParse({
      headline: "Dev",
      unexpected: "nope",
    });
    expect(extraField.success).toBe(false);

    const longHeadline = profileInputSchema.safeParse({
      headline: "a".repeat(PROFILE_LIMITS.headlineMax + 1),
    });
    expect(longHeadline.success).toBe(false);

    const tooManySkills = profileInputSchema.safeParse({
      skills: Array.from(
        { length: PROFILE_LIMITS.skillsMaxItems + 1 },
        (_, idx) => ({ name: `Skill ${idx}`, years: 1 })
      ),
    });
    expect(tooManySkills.success).toBe(false);

    // 30 experiências * 2500 chars + bullets > 100 KB
    const hugeExperiences = Array.from({ length: 30 }, (_, idx) => ({
      company: `Empresa ${idx}`,
      role: `Cargo ${idx}`,
      startDate: "2020-01",
      description: "x".repeat(2500),
      bullets: Array.from({ length: 5 }, () => "b".repeat(400)),
    }));
    const overLimit = profileInputSchema.safeParse({
      experiences: hugeExperiences,
    });
    expect(overLimit.success).toBe(false);
    expect(
      new TextEncoder().encode(JSON.stringify({ experiences: hugeExperiences }))
        .byteLength
    ).toBeGreaterThan(MAX_PROFILE_PAYLOAD_BYTES);
  });
});
