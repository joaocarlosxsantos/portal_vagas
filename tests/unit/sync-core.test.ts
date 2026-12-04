import { describe, expect, it } from "vitest";
import {
  createFakeSourceAdapter,
  createTestAdapterRegistry,
  PRODUCTION_ADAPTER_REGISTRY,
} from "@/adapters/fake";
import {
  computeBreakerOnFailure,
  computeBreakerOnSuccess,
  isBreakerCurrentlyOpen,
} from "@/services/sync/breaker";
import {
  computeRetryDecision,
  parseRetryAfterSeconds,
} from "@/services/sync/retry";
import {
  assertPayloadWithinLimit,
  normalizeCanonicalJobUrl,
  prepareValidatedBatchForCommit,
  sanitizeNormalizedJobDraft,
  SYNC_BREAKER_BASE_OPEN_SECONDS,
  SYNC_BREAKER_MAX_OPEN_SECONDS,
  SYNC_HTML_MAX_BYTES,
  SYNC_JSON_MAX_BYTES,
  SYNC_MAX_CURSOR_BYTES,
  SYNC_MAX_DESCRIPTION_CHARS,
} from "@/services/sync/schemas";

describe("PR-07 sync schemas, URL normalization, retry, breaker and fake adapter", () => {
  it("normaliza URL canônica preservando IDs funcionais (gh_jid) e removendo apenas tracking", () => {
    expect(
      normalizeCanonicalJobUrl(
        "https://Boards.Greenhouse.io:443/company/jobs/12345?utm_source=x&fbclid=y&gh_jid=9876&gclid=z#apply"
      )
    ).toBe("https://boards.greenhouse.io/company/jobs/12345?gh_jid=9876");

    expect(
      normalizeCanonicalJobUrl("http://boards.greenhouse.io/jobs/1")
    ).toBeNull();
    expect(
      normalizeCanonicalJobUrl("https://127.0.0.1/jobs/1")
    ).toBeNull();
    expect(
      normalizeCanonicalJobUrl("https://localhost/jobs/1")
    ).toBeNull();
    expect(
      normalizeCanonicalJobUrl("https://user:pass@boards.greenhouse.io/jobs/1")
    ).toBeNull();
  });

  it("valida rascunhos normalizados sem inventar campos ausentes e respeita limites de payload/descrição", () => {
    const valid = sanitizeNormalizedJobDraft({
      externalId: "job-1",
      canonicalUrl: "https://empresa.gupy.io/job/1?utm_medium=social&ref=abc",
      title: "Pessoa Desenvolvedora Backend C#",
      company: null,
      descriptionText: "Descrição segura com texto simples.",
      stackTags: ["CSharp", "csharp", "dotnet"],
      contractType: "unknown",
      workMode: "remote",
      seniority: "unknown",
      country: null,
      location: null,
      eligibleCountries: [],
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: "unknown",
      publishedAt: null,
      expiresAt: null,
      contentHash: "",
    });

    expect(valid.valid).toBe(true);
    if (valid.valid) {
      expect(valid.draft.canonicalUrl).toBe("https://empresa.gupy.io/job/1");
      expect(valid.draft.stackTags).toEqual(["csharp", "dotnet"]);
      expect(valid.draft.company).toBeNull();
      expect(valid.draft.contractType).toBe("unknown");
      expect(valid.draft.contentHash).toMatch(/^[0-9a-f]{64}$/);
    }

    expect(sanitizeNormalizedJobDraft({
      externalId: "job-nul",
      canonicalUrl: "https://empresa.gupy.io/job/3",
      title: "Dev",
      company: null,
      descriptionText: "unsafe\u0000text",
      stackTags: [],
      contractType: "unknown",
      workMode: "unknown",
      seniority: "unknown",
      country: null,
      location: null,
      eligibleCountries: [],
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: "unknown",
      publishedAt: null,
      expiresAt: null,
      contentHash: "",
    }).valid).toBe(false);

    const tooLong = sanitizeNormalizedJobDraft({
      externalId: "job-long",
      canonicalUrl: "https://empresa.gupy.io/job/2",
      title: "Dev",
      company: null,
      descriptionText: "x".repeat(SYNC_MAX_DESCRIPTION_CHARS + 1),
      stackTags: [],
      contractType: "unknown",
      workMode: "unknown",
      seniority: "unknown",
      country: null,
      location: null,
      eligibleCountries: [],
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: "unknown",
      publishedAt: null,
      expiresAt: null,
      contentHash: "",
    });
    expect(tooLong.valid).toBe(false);

    expect(() =>
      assertPayloadWithinLimit(SYNC_JSON_MAX_BYTES, "http_json")
    ).not.toThrow();
    expect(() =>
      assertPayloadWithinLimit(SYNC_JSON_MAX_BYTES + 1, "http_json")
    ).toThrow();
    expect(() =>
      assertPayloadWithinLimit(SYNC_HTML_MAX_BYTES + 1, "http_html")
    ).toThrow();
  });

  it("interpreta Retry-After e decide retry no orçamento, defer para fila ou abertura de breaker", () => {
    const fixedNow = Date.parse("2026-12-02T10:00:00.000Z");
    expect(parseRetryAfterSeconds("120", fixedNow)).toBe(120);
    expect(
      parseRetryAfterSeconds("Wed, 02 Dec 2026 10:01:30 GMT", fixedNow)
    ).toBe(90);

    // Retry-After longo (> orçamento restante) deve diferir para a fila sem dormir
    const longRateLimit = computeRetryDecision({
      category: "rate_limit",
      errorCode: "http_429",
      retryIndex: 0,
      retryAfterSeconds: 180,
      remainingBudgetMs: 30_000,
      rng: () => 0,
    });
    expect(longRateLimit).toEqual({
      action: "defer_queue",
      delaySeconds: 180,
      errorCode: "http_429",
    });

    // 5xx dentro do orçamento usa backoff 1s/2s + jitter
    const firstRetry = computeRetryDecision({
      category: "transient",
      errorCode: "http_503",
      retryIndex: 0,
      retryAfterSeconds: null,
      remainingBudgetMs: 30_000,
      rng: () => 0.5,
    });
    expect(firstRetry).toEqual({
      action: "retry_in_budget",
      delayMs: 1125,
      errorCode: "http_503",
    });

    // Esgotou 2 retries -> falha a rodada (sem abrir breaker sozinho se < 3 rodadas)
    const exhausted = computeRetryDecision({
      category: "transient",
      errorCode: "http_503",
      retryIndex: 2,
      retryAfterSeconds: null,
      remainingBudgetMs: 30_000,
      rng: () => 0,
    });
    expect(exhausted).toEqual({
      action: "fail_run",
      openBreakerImmediately: false,
      errorCode: "http_503",
    });

    // 401/403 abre circuito imediatamente
    const forbidden = computeRetryDecision({
      category: "auth_blocked",
      errorCode: "http_403",
      retryIndex: 0,
      retryAfterSeconds: null,
      remainingBudgetMs: 30_000,
    });
    expect(forbidden).toEqual({
      action: "fail_run",
      openBreakerImmediately: true,
      errorCode: "http_403",
    });

    // 400/422 e oversize falham sem loop
    expect(
      computeRetryDecision({
        category: "client_config",
        errorCode: "http_422",
        retryIndex: 0,
        retryAfterSeconds: null,
        remainingBudgetMs: 30_000,
      })
    ).toEqual({
      action: "fail_run",
      openBreakerImmediately: false,
      errorCode: "http_422",
    });
    expect(
      computeRetryDecision({
        category: "oversize",
        errorCode: "payload_oversize",
        retryIndex: 0,
        retryAfterSeconds: null,
        remainingBudgetMs: 30_000,
      })
    ).toEqual({
      action: "fail_run",
      openBreakerImmediately: false,
      errorCode: "payload_oversize",
    });
  });

  it("abre circuit breaker após 3 rodadas falhas, dobra em half_open até 24h e fecha no sucesso", () => {
    const t0 = Date.parse("2026-12-02T12:00:00.000Z");

    const f1 = computeBreakerOnFailure({
      currentState: "closed",
      currentFailureCount: 0,
      openImmediately: false,
      nowMs: t0,
    });
    expect(f1.breakerState).toBe("closed");
    expect(f1.failureCount).toBe(1);

    const f2 = computeBreakerOnFailure({
      currentState: f1.breakerState,
      currentFailureCount: f1.failureCount,
      openImmediately: false,
      nowMs: t0,
    });
    expect(f2.breakerState).toBe("closed");
    expect(f2.failureCount).toBe(2);

    const f3 = computeBreakerOnFailure({
      currentState: f2.breakerState,
      currentFailureCount: f2.failureCount,
      openImmediately: false,
      nowMs: t0,
    });
    expect(f3.breakerState).toBe("open");
    expect(f3.failureCount).toBe(3);
    expect(f3.breakerUntil?.getTime()).toBe(
      t0 + SYNC_BREAKER_BASE_OPEN_SECONDS * 1000
    );
    expect(
      isBreakerCurrentlyOpen("open", f3.breakerUntil, t0 + 60_000)
    ).toBe(true);

    // Half-open que falha novamente dobra o período (30m -> 60m), limitado a 24h
    const f4 = computeBreakerOnFailure({
      currentState: "half_open",
      currentFailureCount: f3.failureCount,
      openImmediately: false,
      nowMs: t0,
    });
    expect(f4.breakerState).toBe("open");
    expect(f4.breakerUntil?.getTime()).toBe(
      t0 + SYNC_BREAKER_BASE_OPEN_SECONDS * 2 * 1000
    );

    const fCap = computeBreakerOnFailure({
      currentState: "half_open",
      currentFailureCount: 15,
      openImmediately: false,
      nowMs: t0,
    });
    expect(fCap.breakerUntil?.getTime()).toBe(
      t0 + SYNC_BREAKER_MAX_OPEN_SECONDS * 1000
    );

    const ok = computeBreakerOnSuccess();
    expect(ok).toEqual({
      breakerState: "closed",
      failureCount: 0,
      breakerUntil: null,
    });
  });

  it("mantém registro de produção sem adaptadores fake e permite registry explícito em testes", () => {
    expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter("gupy")?.policy.key).toBe("gupy");
    expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter("remoteok")?.policy.key).toBe("remoteok");
    expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter("himalayas")?.policy.key).toBe("himalayas");
    expect(PRODUCTION_ADAPTER_REGISTRY.getAdapter("jobicy")?.policy.key).toBe("jobicy");

    const fake = createFakeSourceAdapter({
      key: "gupy",
      fetchBatch: async () => ({
        items: [],
        nextCursor: null,
        hasMore: false,
      }),
    });
    const testReg = createTestAdapterRegistry({ gupy: fake });
    expect(testReg.getAdapter("gupy")).toBe(fake);
    expect(testReg.getAdapter("lever")).toBeNull();
  });

  it("rejeita 101 itens como oversize sem truncar, rejeita hasMore sem cursor e bloqueia succeeded/scopeAuthoritative quando há rejeições na rodada (CTO07-01)", () => {
    const validItem = (idx: number) => ({
      externalId: `ext-${idx}`,
      canonicalUrl: `https://empresa.gupy.io/job/${idx}`,
      title: `Vaga ${idx}`,
      company: "Empresa Teste",
      descriptionText: "Descrição válida.",
      stackTags: ["typescript"],
      contractType: "clt" as const,
      workMode: "remote" as const,
      seniority: "junior" as const,
      country: "BR",
      location: "Remoto",
      eligibleCountries: ["BR"],
      salaryMin: null,
      salaryMax: null,
      currency: null,
      salaryPeriod: "unknown" as const,
      publishedAt: new Date("2026-12-01T10:00:00.000Z"),
      expiresAt: null,
      contentHash: "",
    });

    // 101 itens -> falha oversize sem truncar para 100
    const oversizeRes = prepareValidatedBatchForCommit(
      {
        items: Array.from({ length: 101 }, (_, i) => validItem(i + 1)),
        nextCursor: null,
        hasMore: false,
        scopeAuthoritative: true,
      },
      0
    );
    expect(oversizeRes).toMatchObject({
      ok: false,
      category: "oversize",
      errorCode: "payload_oversize",
    });

    // hasMore=true com nextCursor=null -> falha malformed_contract sem virar hasMore=false
    const brokenCursorRes = prepareValidatedBatchForCommit(
      {
        items: [validItem(1)],
        nextCursor: null,
        hasMore: true,
        scopeAuthoritative: true,
      },
      0
    );
    expect(brokenCursorRes).toMatchObject({
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
    });

    // hasMore=false com nextCursor residual -> falha malformed_contract
    const conflictingCursorRes = prepareValidatedBatchForCommit(
      {
        items: [validItem(1)],
        nextCursor: { page: 2 },
        hasMore: false,
        scopeAuthoritative: false,
      },
      0
    );
    expect(conflictingCursorRes).toMatchObject({
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
    });

    // hasMore=true com nextCursor acima do limite de bytes ou não serializável -> falha malformed_contract
    const oversizeCursorRes = prepareValidatedBatchForCommit(
      {
        items: [validItem(1)],
        nextCursor: { token: "x".repeat(SYNC_MAX_CURSOR_BYTES + 1) },
        hasMore: true,
        scopeAuthoritative: false,
      },
      0
    );
    expect(oversizeCursorRes).toMatchObject({
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
    });

    const circularCursor: Record<string, unknown> = { page: 2 };
    circularCursor.self = circularCursor;
    const nonSerializableCursorRes = prepareValidatedBatchForCommit(
      {
        items: [validItem(1)],
        nextCursor: circularCursor,
        hasMore: true,
        scopeAuthoritative: false,
      },
      0
    );
    expect(nonSerializableCursorRes).toMatchObject({
      ok: false,
      category: "malformed",
      errorCode: "malformed_contract",
    });

    // Rejeição na página atual bloqueia scopeAuthoritative e terminal succeeded
    const invalidDraft = { ...validItem(2), canonicalUrl: "http://invalida.example" };
    const rejectedInBatch = prepareValidatedBatchForCommit(
      {
        items: [validItem(1), invalidDraft],
        nextCursor: null,
        hasMore: false,
        scopeAuthoritative: true,
      },
      0
    );
    expect(rejectedInBatch.ok).toBe(true);
    if (rejectedInBatch.ok) {
      expect(rejectedInBatch.batchRejectedCount).toBe(1);
      expect(rejectedInBatch.scopeAuthoritative).toBe(false);
      expect(rejectedInBatch.terminalRunState).toBe("partial");
    }

    // Rejeição herdada de página anterior (priorRejectedCount=1) bloqueia succeeded mesmo na página final limpa
    const cleanFinalAfterPriorRejection = prepareValidatedBatchForCommit(
      {
        items: [validItem(3)],
        nextCursor: null,
        hasMore: false,
        scopeAuthoritative: true,
      },
      1
    );
    expect(cleanFinalAfterPriorRejection.ok).toBe(true);
    if (cleanFinalAfterPriorRejection.ok) {
      expect(cleanFinalAfterPriorRejection.batchRejectedCount).toBe(0);
      expect(cleanFinalAfterPriorRejection.totalRejectedCount).toBe(1);
      expect(cleanFinalAfterPriorRejection.scopeAuthoritative).toBe(false);
      expect(cleanFinalAfterPriorRejection.terminalRunState).toBe("partial");
    }

    // Rodada completa limpa (0 rejeições) mantém scopeAuthoritative=true e succeeded
    const cleanFinal = prepareValidatedBatchForCommit(
      {
        items: [validItem(4)],
        nextCursor: null,
        hasMore: false,
        scopeAuthoritative: true,
      },
      0
    );
    expect(cleanFinal.ok).toBe(true);
    if (cleanFinal.ok) {
      expect(cleanFinal.scopeAuthoritative).toBe(true);
      expect(cleanFinal.terminalRunState).toBe("succeeded");
    }
  });
});
