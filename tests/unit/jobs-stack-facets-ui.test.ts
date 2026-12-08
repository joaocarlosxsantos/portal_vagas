import { describe, expect, it } from "vitest";
import { resolveNextStackFacets } from "@/components/jobs/jobs-explorer";
import {
  INITIAL_STACK_FACETS_LIMIT,
  selectVisibleStackFacets,
} from "@/components/jobs/jobs-filters-panel";
import type { StackFacet } from "@/services/jobs/stack-tags";

function makeFacets(count: number): StackFacet[] {
  return Array.from({ length: count }, (_, idx) => ({
    value: `tech-${idx + 1}`,
    label: `Tech ${idx + 1}`,
    count: count - idx,
  }));
}

describe("UI de stack facets e preservação de estado", () => {
  it("limita facets iniciais e mantém selecionados visíveis mesmo acima do limite", () => {
    const facets = makeFacets(30);

    const initial = selectVisibleStackFacets(facets, [], "", false);
    expect(initial).toHaveLength(INITIAL_STACK_FACETS_LIMIT);
    expect(initial[0]?.value).toBe("tech-1");
    expect(initial.at(-1)?.value).toBe(`tech-${INITIAL_STACK_FACETS_LIMIT}`);

    const withSelectedAboveLimit = selectVisibleStackFacets(
      facets,
      ["tech-20", "tech-28"],
      "",
      false
    );
    expect(withSelectedAboveLimit).toHaveLength(INITIAL_STACK_FACETS_LIMIT + 2);
    expect(withSelectedAboveLimit.some((f) => f.value === "tech-20")).toBe(true);
    expect(withSelectedAboveLimit.some((f) => f.value === "tech-28")).toBe(true);
  });

  it("busca em toda a lista quando há termo e exibe tudo ao expandir", () => {
    const facets = makeFacets(30);

    const searched = selectVisibleStackFacets(facets, ["tech-2"], "Tech 25", false);
    expect(searched.map((f) => f.value)).toEqual(["tech-25"]);

    const expanded = selectVisibleStackFacets(facets, [], "", true);
    expect(expanded).toHaveLength(30);
  });

  it("preserva stackFacets da primeira página no append por cursor e substitui no replace", () => {
    const page1Facets = makeFacets(3);
    const updatedFacets = makeFacets(1);

    expect(resolveNextStackFacets(page1Facets, "append", undefined)).toBe(
      page1Facets
    );
    expect(resolveNextStackFacets(page1Facets, "append", [])).toBe(page1Facets);
    expect(resolveNextStackFacets(page1Facets, "replace", updatedFacets)).toBe(
      updatedFacets
    );
    expect(resolveNextStackFacets(page1Facets, "replace", undefined)).toEqual([]);
  });
});
