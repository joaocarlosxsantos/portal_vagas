import type {
  JobSourceAdapter,
  SourceCompliancePolicy,
  SourceFetchInput,
  SourceFetchResult,
} from "@/adapters/contracts";
import type { Tier1JobSourceKey } from "@/db/contracts";

export interface SyncAdapterRegistry {
  getAdapter(key: string): JobSourceAdapter | null;
}

/**
 * Em produção (PR-07), nenhuma fonte Tier 1 tem adaptador real ativado ainda.
 * O adaptador fake permanece exclusivamente para injeção em suítes de teste.
 */
export const PRODUCTION_ADAPTER_REGISTRY: SyncAdapterRegistry = {
  getAdapter(): JobSourceAdapter | null {
    return null;
  },
};

export interface FakeSourceAdapterOptions {
  key?: Tier1JobSourceKey;
  ttlSeconds?: number;
  slowIngestOnly?: boolean;
  trustedHosts?: readonly string[];
  fetchBatch: (input: SourceFetchInput) => Promise<SourceFetchResult>;
}

/**
 * Adaptador sintético determinístico exclusivo para testes de fila,
 * paginação, retries, breaker, leases, fencing e tombstone.
 */
export function createFakeSourceAdapter(
  options: FakeSourceAdapterOptions
): JobSourceAdapter {
  const policy: SourceCompliancePolicy = {
    key: options.key ?? "gupy",
    adapterType: "http_json",
    trustedHosts: options.trustedHosts ?? ["example.invalid"],
    ttlSeconds: options.ttlSeconds ?? 7200,
    attributionRequired: false,
    slowIngestOnly: options.slowIngestOnly ?? false,
  };

  return {
    policy,
    fetchBatch(input: SourceFetchInput): Promise<SourceFetchResult> {
      return options.fetchBatch(input);
    },
  };
}

export function createTestAdapterRegistry(
  adapters: Record<string, JobSourceAdapter>
): SyncAdapterRegistry {
  return {
    getAdapter(key: string): JobSourceAdapter | null {
      return Object.prototype.hasOwnProperty.call(adapters, key)
        ? (adapters[key] ?? null)
        : null;
    },
  };
}
