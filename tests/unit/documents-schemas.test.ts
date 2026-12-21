import { describe, expect, it } from "vitest";
import {
  createDocumentSchema,
  DOCUMENT_LIMITS,
  postDocumentSchema,
  updateDocumentSchema,
} from "@/services/documents/schemas";

describe("T3: schemas Zod de documentos", () => {
  it("aceita criação direta e geração automática com strict()", () => {
    const created = createDocumentSchema.parse({
      kind: "resume",
      title: "Currículo Backend",
      content: "# Dev\n\nResumo.",
    });
    expect(created.jobId).toBeNull();

    const generated = postDocumentSchema.parse({
      generate: true,
      kind: "cover_letter",
      jobId: "11111111-1111-4111-8111-111111111111",
      locale: "en",
    });
    expect("generate" in generated && generated.generate).toBe(true);
  });

  it("rejeita campos extras, título vazio/longo, conteúdo acima do limite e update vazio", () => {
    expect(() =>
      createDocumentSchema.parse({
        kind: "resume",
        title: "Ok",
        content: "Ok",
        extra: "nope",
      })
    ).toThrow();

    expect(() =>
      createDocumentSchema.parse({
        kind: "resume",
        title: "   ",
        content: "Ok",
      })
    ).toThrow();

    expect(() =>
      createDocumentSchema.parse({
        kind: "resume",
        title: "a".repeat(DOCUMENT_LIMITS.titleMax + 1),
        content: "Ok",
      })
    ).toThrow();

    expect(() =>
      createDocumentSchema.parse({
        kind: "resume",
        title: "Ok",
        content: "a".repeat(DOCUMENT_LIMITS.contentMax + 1),
      })
    ).toThrow();

    expect(() => updateDocumentSchema.parse({})).toThrow();
  });
});
