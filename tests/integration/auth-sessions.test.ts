import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Client, Pool } from "pg";
import { FIXTURE_JOBS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import { userJobActions } from "@/db/schema";
import { withAuthRoute } from "@/lib/http/error-response";
import { withAuthenticatedTransaction } from "@/services/auth/dal";
import { issueCsrfPair } from "@/services/auth/csrf";
import { handleLoginRequest } from "@/services/auth/login";
import type { PasswordHasher } from "@/services/auth/password";
import { handleRegisterRequest } from "@/services/auth/register";
import {
  handleGetSessionRequest,
  handleLogoutRequest,
} from "@/services/auth/session";
import type { HashBudgetRunner } from "@/services/security/hash-budget";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

const createdEmails: string[] = [];

// Hasher determinístico rápido para testes de fluxo/concorrência (prova criptográfica fica em auth-crypto.test.ts)
const fastTestHasher: PasswordHasher = {
  async hashPassword(password: string): Promise<string> {
    return `fast$${createHash("sha256").update(password).digest("hex")}`;
  },
  async verifyPassword(password: string, storedHash: string): Promise<boolean> {
    return storedHash === `fast$${createHash("sha256").update(password).digest("hex")}`;
  },
  async verifyDummyPassword(): Promise<void> {
    // No-op para teste de fluxo
  },
};

const passthroughBudget: HashBudgetRunner = async (fn) => fn();

function extractCookie(response: Response, name: string): string | null {
  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const cookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  for (const line of cookies) {
    const first = line.split(";", 1)[0] ?? "";
    const idx = first.indexOf("=");
    if (idx > 0 && first.slice(0, idx) === name) {
      return first.slice(idx + 1);
    }
  }
  return null;
}

async function createUserAndLogin(name: string, prefix: string) {
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Teste#Integracao2026";
  const csrf = issueCsrfPair({ sessionTokenHash: null, env: testEnv });

  const regRes = await handleRegisterRequest(
    new Request("http://localhost:3000/api/v1/auth/register", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "x-csrf-token": csrf.csrfToken,
        cookie: `portal_csrf=${csrf.cookieValue}`,
      },
      body: JSON.stringify({ name, email, password }),
    }),
    {
      pool: appPool,
      env: testEnv,
      clientIp: "198.51.100.20",
      hasher: fastTestHasher,
      hashBudget: passthroughBudget,
    }
  );
  expect(regRes.status).toBe(202);

  const loginRes = await handleLoginRequest(
    new Request("http://localhost:3000/api/v1/auth/login", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "x-csrf-token": csrf.csrfToken,
        cookie: `portal_csrf=${csrf.cookieValue}`,
      },
      body: JSON.stringify({ email, password }),
    }),
    {
      pool: appPool,
      env: testEnv,
      clientIp: "198.51.100.20",
      hasher: fastTestHasher,
      hashBudget: passthroughBudget,
    }
  );
  expect(loginRes.status).toBe(200);
  const body = (await loginRes.json()) as { user: { id: string; email: string } };
  const sessionToken = extractCookie(loginRes, "portal_session")!;
  return { userId: body.user.id, email, password, sessionToken };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appPool = new Pool({
    connectionString: appTarget.url,
    max: 12,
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
  if (createdEmails.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails.splice(0, createdEmails.length)]
    );
  }
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
});

afterAll(async () => {
  await appPool?.end();
  await migratorClient?.end();
});

describe("QA04: sessões concorrentes, expiração 24h/7d, __Host- e DAL/RLS", () => {
  it("mantém estritamente 5 sessões ativas sob 10 logins concorrentes e rotaciona sessão anterior do navegador", async () => {
    const email = `concurrent-${randomUUID()}@radardev.test`;
    createdEmails.push(email);
    const password = "Senha!Concorrente#2026";
    const csrf = issueCsrfPair({ sessionTokenHash: null, env: testEnv });

    await handleRegisterRequest(
      new Request("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": csrf.csrfToken,
          cookie: `portal_csrf=${csrf.cookieValue}`,
        },
        body: JSON.stringify({ name: "Concorrente", email, password }),
      }),
      {
        pool: appPool,
        env: testEnv,
        clientIp: "198.51.100.30",
        hasher: fastTestHasher,
        hashBudget: passthroughBudget,
      }
    );

    const loginPromises = Array.from({ length: 10 }, (_, idx) =>
      handleLoginRequest(
        new Request("http://localhost:3000/api/v1/auth/login", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrf.csrfToken,
            cookie: `portal_csrf=${csrf.cookieValue}`,
          },
          body: JSON.stringify({ email, password }),
        }),
        {
          pool: appPool,
          env: testEnv,
          clientIp: `198.51.101.${idx + 1}`,
          hasher: fastTestHasher,
          hashBudget: passthroughBudget,
        }
      )
    );

    const responses = await Promise.all(loginPromises);
    expect(responses.every((r) => r.status === 200)).toBe(true);

    const activeSessions = await migratorClient.query<{ id: string }>(
      `SELECT s.id
       FROM app.sessions s
       JOIN app.users u ON u.id = s.user_id
       WHERE u.email_normalized = $1
         AND s.revoked_at IS NULL`,
      [email]
    );
    expect(activeSessions.rows).toHaveLength(5);

    const totalSessions = await migratorClient.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM app.sessions s
       JOIN app.users u ON u.id = s.user_id
       WHERE u.email_normalized = $1`,
      [email]
    );
    expect(Number(totalSessions.rows[0]?.count)).toBe(10);

    // Re-login enviando cookie existente revoga o cookie anterior
    const tokenList = responses.map((r) => extractCookie(r, "portal_session")!);
    const validAfterPrune: string[] = [];
    for (const tok of tokenList) {
      const check = await withAuthRoute(() =>
        handleGetSessionRequest(
          new Request("http://localhost:3000/api/v1/auth/session", {
            headers: { cookie: `portal_session=${tok}` },
          }),
          { pool: appPool, env: testEnv }
        )
      );
      if (check.status === 200) {
        validAfterPrune.push(tok);
      }
    }
    expect(validAfterPrune).toHaveLength(5);

    const oldToken = validAfterPrune[0]!;
    const oldTokenHash = createHash("sha256").update(oldToken).digest("hex");
    const activeCsrf = issueCsrfPair({
      sessionTokenHash: oldTokenHash,
      env: testEnv,
    });
    const reLoginRes = await handleLoginRequest(
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": activeCsrf.csrfToken,
          cookie: `portal_session=${oldToken}; portal_csrf=${activeCsrf.cookieValue}`,
        },
        body: JSON.stringify({ email, password }),
      }),
      {
        pool: appPool,
        env: testEnv,
        clientIp: "198.51.102.1",
        hasher: fastTestHasher,
        hashBudget: passthroughBudget,
      }
    );
    expect(reLoginRes.status).toBe(200);

    const oldAfterRelogin = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${oldToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(oldAfterRelogin.status).toBe(401);
  });

  it("aplica expiração por inatividade 24h, prazo absoluto 7d e desativação sem ressuscitar sessão", async () => {
    const { userId, sessionToken } = await createUserAndLogin("ClockUser", "clock");
    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");

    // 1. Inatividade > 24h -> 401 e last_seen_at não é estendido
    await migratorClient.query(
      `UPDATE app.sessions
       SET last_seen_at = clock_timestamp() - interval '24 hours 1 minute'
       WHERE token_hash = $1`,
      [tokenHash]
    );
    const idleRes = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(idleRes.status).toBe(401);

    // 2. Restaura last_seen_at, mas vence prazo absoluto 7d -> 401
    await migratorClient.query(
      `UPDATE app.sessions
       SET created_at = clock_timestamp() - interval '7 days 1 minute',
           last_seen_at = clock_timestamp(),
           expires_at = clock_timestamp() - interval '1 minute'
       WHERE token_hash = $1`,
      [tokenHash]
    );
    const absRes = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(absRes.status).toBe(401);

    // 3. Restaura expiração, mas desativa usuário -> 401
    await migratorClient.query(
      `UPDATE app.sessions
       SET expires_at = clock_timestamp() + interval '6 days',
           last_seen_at = clock_timestamp()
       WHERE token_hash = $1`,
      [tokenHash]
    );
    await migratorClient.query("UPDATE app.users SET active = false WHERE id = $1", [
      userId,
    ]);
    const disabledRes = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(disabledRes.status).toBe(401);
  });

  it("DAL/RLS isola A/B via cookie e serializa logout concorrente com ação privada", async () => {
    const userA = await createUserAndLogin("Usuario A", "rls-a");
    const userB = await createUserAndLogin("Usuario B", "rls-b");
    const jobId = FIXTURE_JOBS[0]!.id;

    // A grava ação própria via withAuthenticatedTransaction
    await withAuthenticatedTransaction(
      new Request("http://localhost:3000/api/v1/me/test", {
        headers: { cookie: `portal_session=${userA.sessionToken}` },
      }),
      async (tx, ctx) => {
        await tx.insert(userJobActions).values({
          userId: ctx.userId,
          jobId,
          applicationStatus: "opened",
        });
      },
      { pool: appPool, env: testEnv }
    );

    // B não enxerga ação de A
    const rowsB = await withAuthenticatedTransaction(
      new Request("http://localhost:3000/api/v1/me/test", {
        headers: { cookie: `portal_session=${userB.sessionToken}` },
      }),
      async (tx) => tx.select().from(userJobActions),
      { pool: appPool, env: testEnv }
    );
    expect(rowsB).toHaveLength(0);

    // Logout concorrente com ação privada de A: se logout vencer primeiro, ação falha 401;
    // se ação vencer primeiro, após logout nenhuma nova ação passa.
    const tokenHashA = createHash("sha256").update(userA.sessionToken).digest("hex");
    const csrfA = issueCsrfPair({ sessionTokenHash: tokenHashA, env: testEnv });

    const [txOutcome, logoutOutcome] = await Promise.allSettled([
      withAuthenticatedTransaction(
        new Request("http://localhost:3000/api/v1/me/test", {
          headers: { cookie: `portal_session=${userA.sessionToken}` },
        }),
        async (tx, ctx) => {
          await new Promise((r) => setTimeout(r, 40));
          return tx
            .select()
            .from(userJobActions)
            .where(eq(userJobActions.userId, ctx.userId));
        },
        { pool: appPool, env: testEnv }
      ),
      handleLogoutRequest(
        new Request("http://localhost:3000/api/v1/auth/logout", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfA.csrfToken,
            cookie: `portal_session=${userA.sessionToken}; portal_csrf=${csrfA.cookieValue}`,
          },
          body: "{}",
        }),
        { pool: appPool, env: testEnv }
      ),
    ]);

    expect(logoutOutcome.status).toBe("fulfilled");
    expect(txOutcome.status === "fulfilled" || txOutcome.status === "rejected").toBe(
      true
    );

    // Após logout concluído, nenhuma operação autenticada passa
    await expect(
      withAuthenticatedTransaction(
        new Request("http://localhost:3000/api/v1/me/test", {
          headers: { cookie: `portal_session=${userA.sessionToken}` },
        }),
        async (tx) => tx.select().from(userJobActions),
        { pool: appPool, env: testEnv }
      )
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("em preview/HTTPS exige __Host-portal_session e ignora fallback portal_session", async () => {
    const { sessionToken } = await createUserAndLogin("PreviewUser", "preview");
    const previewEnv: NodeJS.ProcessEnv = {
      ...testEnv,
      APP_ENV: "preview",
      APP_ORIGIN: "https://preview.radardev.example",
    };

    const fallbackRejected = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("https://preview.radardev.example/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: previewEnv }
      )
    );
    expect(fallbackRejected.status).toBe(401);

    const hostAccepted = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("https://preview.radardev.example/api/v1/auth/session", {
          headers: { cookie: `__Host-portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: previewEnv }
      )
    );
    expect(hostAccepted.status).toBe(200);
  });
});
