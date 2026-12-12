import { describe, expect, it } from "vitest";
import { normalizeJob } from "@/adapters/normalization";

describe("normalizeJob", () => {
  it("grava a applicationUrl externa validada (sem espaços nas extremidades)", () => {
    const draft = normalizeJob("himalayas", {
      externalId: "job-1",
      title: "Senior TypeScript Engineer",
      company: "Acme",
      sourceJobUrl: "https://himalayas.app/jobs/engineering/acme-senior-ts",
      applicationUrl: "  https://ats.example/apply/123  ",
      descriptionText: "Remote TypeScript role",
      allowExternalApplicationUrl: true,
    });

    expect(draft.applicationUrl).toBe("https://ats.example/apply/123");
  });
});
