import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { createFakeSourceAdapter, createTestAdapterRegistry } from "@/adapters/fake";
import {
  claimNextQueuedRunInDb,
  ensureAllowlistedSourcesInDb,
} from "@/db/repositories/sync-runs";
import * as syncRunsRepo from "@/db/repositories/sync-runs";
import * as claimService from "@/services/sync/claim";
import * as enqueueService from "@/services/sync/enqueue";
import {
  AUTO_ENABLE_SOURCES,
  runCronSyncCycle,
} from "@/services/sync/dispatcher";

describe("Allowlist de ativação automática no cron", () => {
  it("contém exatamente as 6 fontes permitidas em escopo default e nenhuma proibida", () => {
    const keys = AUTO_ENABLE_SOURCES.map((s) => `${s.key}:${s.scopeKey}:${s.tenant}`);
    expect(keys).toEqual([
      "jobicy:default:",
      "remoteok:default:",
      "himalayas:default:",
      "freehire:default:",
      "github-issues-br:default:",
      "programathor:default:",
    ]);

    const forbidden = ["jobgether", "greenhouse", "lever", "ashby", "gupy", "geekhunter", "inhire"];
    for (const key of forbidden) {
      expect(AUTO_ENABLE_SOURCES.some((s) => s.key === key)).toBe(false);
    }
    expect(
      AUTO_ENABLE_SOURCES.filter((s) => s.key === "freehire")
    ).toHaveLength(1);
  });

  it("falha na ativação não derruba a sincronização das fontes já ativas", async () => {
    const ensureSpy = vi
      .spyOn(syncRunsRepo, "ensureAllowlistedSourcesInDb")
      .mockRejectedValueOnce(new Error("db_activation_transient_error"));
    const recoverSpy = vi
      .spyOn(claimService, "recoverExpiredLeases")
      .mockResolvedValueOnce(0);
    const enqueueSpy = vi
      .spyOn(enqueueService, "enqueueDueSourcesForCycle")
      .mockResolvedValueOnce([]);
    const claimSpy = vi
      .spyOn(claimService, "claimNextRunnableSyncLease")
      .mockResolvedValue(null);

    try {
      const fakePool = { query: vi.fn(), connect: vi.fn() } as unknown as Pool;
      const registry = createTestAdapterRegistry({
        gupy: createFakeSourceAdapter({
          key: "gupy",
          fetchBatch: async () => ({
            items: [],
            hasMore: false,
            nextCursor: null,
          }),
        }),
      });

      const result = await runCronSyncCycle({
        syncPool: fakePool,
        adapterRegistry: registry,
        runCleanup: false,
      });

      expect(ensureSpy).toHaveBeenCalledTimes(1);
      expect(recoverSpy).toHaveBeenCalledTimes(1);
      expect(enqueueSpy).toHaveBeenCalledTimes(1);
      expect(result.batchesExecuted).toBe(0);
    } finally {
      ensureSpy.mockRestore();
      recoverSpy.mockRestore();
      enqueueSpy.mockRestore();
      claimSpy.mockRestore();
    }
  });

  it("não religa fonte existente quando INSERT não insere e UPDATE exige ausência de histórico em sync_runs", async () => {
    const executedQueries: string[] = [];
    const fakeClient = {
      query: vi.fn(async (text: string) => {
        executedQueries.push(text);
        if (text.startsWith("INSERT INTO app.job_sources")) {
          return { rowCount: 0, rows: [] };
        }
        if (text.startsWith("UPDATE app.job_sources")) {
          // Simula que já existe histórico em sync_runs -> UPDATE não altera nenhuma linha
          return { rowCount: 0, rows: [] };
        }
        return { rowCount: 0, rows: [] };
      }),
      release: vi.fn(),
    };
    const fakePool = {
      connect: vi.fn(async () => fakeClient),
      query: vi.fn(async () => ({
        rows: [{ role_name: "radardev_test_sync", is_super: false, bypass_rls: false }],
      })),
    } as unknown as Pool;

    const outcome = await ensureAllowlistedSourcesInDb(fakePool, [
      AUTO_ENABLE_SOURCES[0]!,
    ]);

    expect(outcome).toEqual({ inserted: 0, enabled: 0 });
    const updateQuery = executedQueries.find((q) =>
      q.startsWith("UPDATE app.job_sources")
    );
    expect(updateQuery).toBeDefined();
    expect(updateQuery).toContain("NOT EXISTS");
    expect(updateQuery).toContain("app.sync_runs");
    expect(updateQuery).toContain("s.last_success_at IS NULL");
    expect(updateQuery).toContain("autoEnabled");
    expect(updateQuery).toContain("COALESCE(s.budget, '{}'::jsonb)");
  });

  it("persiste marcador autoEnabled no budget no INSERT para sobreviver à retenção de sync_runs", async () => {
    const insertParams: unknown[][] = [];
    const fakeClient = {
      query: vi.fn(async (text: string, params?: unknown[]) => {
        if (text.startsWith("INSERT INTO app.job_sources")) {
          if (params) insertParams.push(params);
          return { rowCount: 1, rows: [{ id: "src-1" }] };
        }
        return { rowCount: 0, rows: [] };
      }),
      release: vi.fn(),
    };
    const fakePool = {
      connect: vi.fn(async () => fakeClient),
      query: vi.fn(async () => ({
        rows: [{ role_name: "radardev_test_sync", is_super: false, bypass_rls: false }],
      })),
    } as unknown as Pool;

    const outcome = await ensureAllowlistedSourcesInDb(fakePool, [
      AUTO_ENABLE_SOURCES[0]!,
    ]);

    expect(outcome).toEqual({ inserted: 1, enabled: 0 });
    expect(insertParams).toHaveLength(1);
    const budgetJson = JSON.parse(String(insertParams[0]![6])) as Record<string, unknown>;
    expect(budgetJson.autoEnabled).toBe(true);
  });

  it("claimNextQueuedRunInDb prioriza menor attempt_count e updated_at antes de last_success_at para evitar starvation", async () => {
    const executedQueries: string[] = [];
    const fakeClient = {
      query: vi.fn(async (text: string) => {
        executedQueries.push(text);
        return { rowCount: 0, rows: [] };
      }),
      release: vi.fn(),
    };
    const fakePool = {
      connect: vi.fn(async () => fakeClient),
      query: vi.fn(async () => ({
        rows: [{ role_name: "radardev_test_sync", is_super: false, bypass_rls: false }],
      })),
    } as unknown as Pool;

    const result = await claimNextQueuedRunInDb(fakePool);
    expect(result).toBeNull();

    const selectQuery = executedQueries.find((q) =>
      q.includes("FROM app.sync_runs r")
    );
    expect(selectQuery).toBeDefined();
    expect(selectQuery).toContain(
      "ORDER BY r.attempt_count ASC, r.updated_at ASC, s.last_success_at ASC NULLS FIRST"
    );
  });
});
