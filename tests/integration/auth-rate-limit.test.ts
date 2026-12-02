import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { assertSafeTestTarget } from "@/db/guard";
import {
  claimHashSlot,
  cleanupExpiredRateLimitBuckets,
  ensureHashSlots,
  HASH_SLOT_BUCKET_TYPE,
  HASH_SLOT_KEY_HASHES,
  HASH_SLOT_RELEASED_EXPIRES_AT,
  HASH_SLOT_WINDOW_START,
  releaseHashSlot,
  renewHashSlot,
} from "@/db/repositories/rate-limits";
import { RateLimitError, ServiceUnavailableError } from "@/lib/errors";
import { runWithHashBudget } from "@/services/security/hash-budget";
import {
  enforceLoginRateLimits,
  enforceRegisterRateLimits,
  hashRateLimitKey,
} from "@/services/security/rate-limit";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appPool = new Pool({
    connectionString: appTarget.url,
    max: 8,
    connectionTimeoutMillis: 5000,
  });

  migratorClient = new Client({
    connectionString: migTarget.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");

  testEnv = {
    ...process.env,
    APP_ENV: "test",
    APP_ORIGIN: "http://localhost:3000",
    DATABASE_URL: appTarget.url,
  };
});

afterEach(async () => {
  await migratorClient.query(
    `UPDATE app.rate_limit_buckets
     SET expires_at = $3::timestamptz
     WHERE bucket_type = $1 AND window_start = $2::timestamptz`,
    [HASH_SLOT_BUCKET_TYPE, HASH_SLOT_WINDOW_START, HASH_SLOT_RELEASED_EXPIRES_AT]
  );
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> $1",
    [HASH_SLOT_BUCKET_TYPE]
  );
});

afterAll(async () => {
  await appPool?.end();
  await migratorClient?.end();
});

describe("QA04: rate-limit distribuído, persistência em 429 e orçamento global de hash", () => {
  it("aplica cota 3/h no cadastro, persiste consumo no 429 com cap limite+1 e grava apenas HMAC", async () => {
    const email = `rl-reg-${randomUUID()}@radardev.test`;
    const ip = "198.51.100.40";

    for (let i = 0; i < 3; i += 1) {
      await expect(
        enforceRegisterRateLimits(
          { clientIp: ip, normalizedEmail: email },
          { pool: appPool, env: testEnv }
        )
      ).resolves.toMatchObject({ allowed: true });
    }

    // 4ª e 5ª tentativas devem retornar 429 com Retry-After e commitar até limite+1 (4)
    for (let i = 0; i < 2; i += 1) {
      await expect(
        enforceRegisterRateLimits(
          { clientIp: ip, normalizedEmail: email },
          { pool: appPool, env: testEnv }
        )
      ).rejects.toBeInstanceOf(RateLimitError);
    }

    const secret = testEnv.RATE_LIMIT_HMAC_SECRET!;
    const ipKeyHash = hashRateLimitKey("register_ip", ip, secret);
    const emailKeyHash = hashRateLimitKey("register_email", email, secret);

    const rows = await migratorClient.query<{
      bucket_type: string;
      key_hash: string;
      count: number;
    }>(
      `SELECT bucket_type, key_hash, count
       FROM app.rate_limit_buckets
       WHERE key_hash = ANY($1::char(64)[])`,
      [[ipKeyHash, emailKeyHash]]
    );

    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows) {
      expect(row.count).toBe(4); // cap limite + 1
      expect(row.key_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.key_hash).not.toContain(ip);
      expect(row.key_hash).not.toContain(email);
    }
  });

  it("compartilha cota distribuída de login (20/h por e-mail) entre múltiplos clientes concorrentes", async () => {
    const email = `rl-login-${randomUUID()}@radardev.test`;

    // 25 tentativas concorrentes de IPs distintos para o mesmo e-mail: exatamente 20 passam, 5 tomam 429
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, (_, idx) =>
        enforceLoginRateLimits(
          { clientIp: `198.51.120.${idx + 1}`, normalizedEmail: email },
          { pool: appPool, env: testEnv }
        )
      )
    );

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(20);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) {
      expect(r.reason).toBeInstanceOf(RateLimitError);
    }
  });

  it("controla 2 slots globais no DB, limite 1 por instância e evita ABA/release tardio", async () => {
    await ensureHashSlots(appPool);

    const claim1 = await claimHashSlot(appPool, 60);
    const claim2 = await claimHashSlot(appPool, 60);
    expect(claim1.claimed).toBe(true);
    expect(claim2.claimed).toBe(true);
    if (!claim1.claimed || !claim2.claimed) {
      throw new Error("Expected both slots to be claimed");
    }
    expect(claim1.keyHash).not.toBe(claim2.keyHash);

    // 3º claim global falha com retryAfterSeconds
    const claim3 = await claimHashSlot(appPool, 60);
    expect(claim3.claimed).toBe(false);
    if (!claim3.claimed) {
      expect(claim3.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    }

    // Renovação com geração correta funciona; geração errada falha
    expect(await renewHashSlot(appPool, claim1.keyHash, claim1.generation, 60)).toBe(
      true
    );
    expect(
      await renewHashSlot(appPool, claim1.keyHash, claim1.generation - 1, 60)
    ).toBe(false);

    // Simula expiração de lease do slot 1 e novo dono assumindo com geração maior
    await migratorClient.query(
      `UPDATE app.rate_limit_buckets
       SET expires_at = clock_timestamp() - interval '1 second'
       WHERE bucket_type = $1 AND key_hash = $2 AND window_start = $3::timestamptz`,
      [HASH_SLOT_BUCKET_TYPE, claim1.keyHash, HASH_SLOT_WINDOW_START]
    );

    const claimAfterExpire = await claimHashSlot(appPool, 60);
    expect(claimAfterExpire.claimed).toBe(true);
    if (!claimAfterExpire.claimed) {
      throw new Error("Expected expired slot to be reclaimed");
    }
    expect(claimAfterExpire.keyHash).toBe(claim1.keyHash);
    expect(claimAfterExpire.generation).toBeGreaterThan(claim1.generation);

    // Release tardio com a geração antiga NÃO pode derrubar a posse do novo dono
    expect(
      await releaseHashSlot(appPool, claim1.keyHash, claim1.generation)
    ).toBe(false);

    // Release com geração correta libera o slot
    expect(
      await releaseHashSlot(
        appPool,
        claimAfterExpire.keyHash,
        claimAfterExpire.generation
      )
    ).toBe(true);
    expect(await releaseHashSlot(appPool, claim2.keyHash, claim2.generation)).toBe(
      true
    );

    // Limite de 1 operação simultânea por instância em runWithHashBudget
    let releaseFirst!: () => void;
    const holdPromise = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstOp = runWithHashBudget(
      async () => {
        await holdPromise;
        return "ok";
      },
      { pool: appPool, env: testEnv }
    );

    // Aguarda primeira operação entrar no bloco crítico
    await new Promise((r) => setTimeout(r, 30));

    await expect(
      runWithHashBudget(async () => "second", { pool: appPool, env: testEnv })
    ).rejects.toBeInstanceOf(RateLimitError);

    releaseFirst();
    await expect(firstOp).resolves.toBe("ok");

    // Cleanup não apaga os dois registros reservados de hash_slot
    await cleanupExpiredRateLimitBuckets(appPool);
    const slotCount = await migratorClient.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM app.rate_limit_buckets
       WHERE bucket_type = $1 AND key_hash = ANY($2::char(64)[])`,
      [HASH_SLOT_BUCKET_TYPE, [...HASH_SLOT_KEY_HASHES]]
    );
    expect(Number(slotCount.rows[0]?.count)).toBe(2);
  });

  it("falha fechado (503) quando banco de rate-limit está indisponível", async () => {
    const downPool = new Pool({
      connectionString: "postgres://radardev_test_app:x@127.0.0.1:1/radardev_test",
      max: 1,
      connectionTimeoutMillis: 1000,
    });

    try {
      await expect(
        enforceRegisterRateLimits(
          { clientIp: "198.51.100.99", normalizedEmail: "down@radardev.test" },
          { pool: downPool, env: testEnv }
        )
      ).rejects.toBeInstanceOf(ServiceUnavailableError);
    } finally {
      await downPool.end();
    }
  });
});
