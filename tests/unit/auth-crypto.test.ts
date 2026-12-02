import { describe, expect, it } from "vitest";
import {
  DUMMY_SCRYPT_HASH,
  hashPassword,
  parseScryptHash,
  SCRYPT_PARAMS,
  verifyDummyPassword,
  verifyPassword,
} from "@/services/auth/password";

describe("auth scrypt password hashing, parser and real benchmark", () => {
  it("gera formato exato, salts distintos e verifica com timingSafeEqual (benchmark real)", async () => {
    const password = "Senha!Forte#ComUnicode🚀2026";
    const memBefore = process.memoryUsage().rss;
    const t0 = performance.now();

    const hash1 = await hashPassword(password);
    const hashDurationMs = performance.now() - t0;

    const hash2 = await hashPassword(password);
    const tVerify0 = performance.now();
    const match = await verifyPassword(password, hash1);
    const verifyDurationMs = performance.now() - tVerify0;
    const memAfter = process.memoryUsage().rss;

    // Formato exato: scrypt$v=1$N=131072,r=8,p=1$<salt-b64url>$<hash-b64url>
    expect(hash1).toMatch(
      /^scrypt\$v=1\$N=131072,r=8,p=1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/
    );
    expect(hash2).not.toBe(hash1);
    expect(match).toBe(true);
    expect(await verifyPassword(`${password} `, hash1)).toBe(false);
    expect(await verifyPassword("outra-senha-totalmente-diferente", hash1)).toBe(
      false
    );

    // Benchmark real com N=131072, r=8, p=1, keylen=64, maxmem=256MiB deve ser viável (< 5s)
    expect(SCRYPT_PARAMS).toEqual({
      N: 131072,
      r: 8,
      p: 1,
      keylen: 64,
      saltBytes: 16,
      maxmem: 268435456,
    });
    expect(hashDurationMs).toBeLessThan(5000);
    expect(verifyDurationMs).toBeLessThan(5000);
    expect(memAfter - memBefore).toBeLessThan(350 * 1024 * 1024);

    // Hash fictício possui formato válido e mesmo custo
    expect(parseScryptHash(DUMMY_SCRYPT_HASH)).not.toBeNull();
    await expect(verifyDummyPassword(password)).resolves.toBeUndefined();
  }, 15_000);

  it("parser estrito rejeita parâmetros alterados e hashes corrompidos sem executar scrypt caro", async () => {
    const valid = await hashPassword("senha-de-teste-com-15-chars");
    const parts = valid.split("$");

    const tamperedCases = [
      "not-a-scrypt-hash",
      `${parts[0]}$v=2$${parts[2]}$${parts[3]}$${parts[4]}`,
      `${parts[0]}$v=1$N=1048576,r=8,p=1$${parts[3]}$${parts[4]}`,
      `${parts[0]}$v=1$N=16384,r=8,p=1$${parts[3]}$${parts[4]}`,
      `${parts[0]}$v=1$${parts[2]}$${parts[3]}==$${parts[4]}`,
      `${parts[0]}$v=1$${parts[2]}$short$${parts[4]}`,
      `${parts[0]}$v=1$${parts[2]}$${parts[3]}$short`,
      `${valid}$extra`,
    ];

    for (const candidate of tamperedCases) {
      expect(parseScryptHash(candidate)).toBeNull();
      const start = performance.now();
      expect(await verifyPassword("senha-de-teste-com-15-chars", candidate)).toBe(
        false
      );
      // Rejeição síncrona do parser deve levar poucos milissegundos
      expect(performance.now() - start).toBeLessThan(50);
    }
  }, 15_000);
});
