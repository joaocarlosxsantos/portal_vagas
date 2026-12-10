import { describe, expect, it } from "vitest";
import {
  shouldClearItemsOnLoadError,
  shouldShowApplicationsEmptyState,
} from "@/components/applications/my-applications-client";

describe("my-applications-client helpers", () => {
  it("limpa itens em erro de carga apenas quando mode === 'replace'", () => {
    expect(shouldClearItemsOnLoadError("replace")).toBe(true);
    expect(shouldClearItemsOnLoadError("append")).toBe(false);
  });

  it("oculta empty-state quando há errorState, refreshing, initialLoading ou itens", () => {
    expect(
      shouldShowApplicationsEmptyState({
        initialLoading: false,
        refreshing: false,
        hasError: false,
        itemCount: 0,
      })
    ).toBe(true);

    expect(
      shouldShowApplicationsEmptyState({
        initialLoading: false,
        refreshing: false,
        hasError: true,
        itemCount: 0,
      })
    ).toBe(false);

    expect(
      shouldShowApplicationsEmptyState({
        initialLoading: false,
        refreshing: true,
        hasError: false,
        itemCount: 0,
      })
    ).toBe(false);

    expect(
      shouldShowApplicationsEmptyState({
        initialLoading: true,
        refreshing: false,
        hasError: false,
        itemCount: 0,
      })
    ).toBe(false);

    expect(
      shouldShowApplicationsEmptyState({
        initialLoading: false,
        refreshing: false,
        hasError: false,
        itemCount: 2,
      })
    ).toBe(false);
  });
});
