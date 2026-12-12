import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { closeDbPools } from "@/db/client";
import { FIXTURE_JOBS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import {
  getApiTokenRevocationMarkerHash,
  getApiTokenRevocationMarkerToken,
  validateAndTouchSession,
} from "@/db/repositories/sessions";
import { issueCsrfPair } from "@/services/auth/csrf";
import { handleLoginRequest } from "@/services/auth/login";
import type { PasswordHasher } from "@/services/auth/password";
import { handleRegisterRequest } from "@/services/auth/register";
import { hashSessionToken } from "@/services/auth/session";
import type { HashBudgetRunner } from "@/services/security/hash-budget";
import * as sessionRoute from "../../app/api/v1/auth/session/route";
import * as apiTokenRoute from "../../app/api/v1/me/api-token/route";
import * as mcpRoute from "../../app/api/mcp/route";
import * as externalJobStatusRoute from "../../app/api/v1/external/jobs/[id]/status/route";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;
const savedEnv = { ...process.env };
const createdEmails: string[] = [];

const fastTestHasher: PasswordHasher = {
  async hashPassword(password: string): Promise<string> {
    return `fast$${createHash("sha256").update(password).digest("hex")}`;
  },
  async verifyPassword(password: string, storedHash: string): Promise<boolean> {
    return (
      storedHash === `fast$${createHash("sha256").update(password).digest("hex")}`
    );
  },
  async verifyDummyPassword(): Promise<void> {},
};

const passthroughBudget: HashBudgetRunner = async (fn) => fn();

function extractCookie(response: Response, name: string): string | null {
  const getSetCookie = (
    response.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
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
  const password = "Senha!Teste#Revogacao2026";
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
      clientIp: "198.51.100.40",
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
      clientIp: "198.51.100.40",
      hasher: fastTestHasher,
      hashBudget: passthroughBudget,
    }
  );
  expect(loginRes.status).toBe(200);
  const body = (await loginRes.json()) as {
    user: { id: string; email: string };
  };
  const sessionToken = extractCookie(loginRes, "portal_session")!;
  const sessionCsrf = issueCsrfPair({
    sessionTokenHash: hashSessionToken(sessionToken),
    env: testEnv,
  });

  return {
    userId: body.user.id,
    email,
    sessionToken,
    csrfToken: sessionCsrf.csrfToken,
    csrfCookie: sessionCsrf.cookieValue,
  };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(
    process.env,
    "TEST_DATABASE_MIGRATION_URL"
  );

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

  process.env.APP_ENV = "test";
  process.env.APP_ORIGIN = "http://localhost:3000";
  process.env.DATABASE_URL = appTarget.url;
  process.env.EXTERNAL_API_SECRET =
    "test-integration-external-secret-32-chars-min";
  testEnv = { ...process.env };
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
  await closeDbPools();
  await appPool?.end();
  await migratorClient?.end();
  process.env = savedEnv;
});

describe("Revogação de tokens radardev_v1 em app.sessions", () => {
  it("revoga tokens antigos no REST externo e MCP, mantém novo token e isola outros usuários", async () => {
    const userA = await createUserAndLogin("Usuária A", "revoga-a");
    const userB = await createUserAndLogin("Usuário B", "revoga-b");
    const jobId = FIXTURE_JOBS[0]!.id;

    const issueARes = await apiTokenRoute.POST(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": userA.csrfToken,
          cookie: `portal_session=${userA.sessionToken}; portal_csrf=${userA.csrfCookie}`,
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    );
    expect(issueARes.status).toBe(200);
    const { token: oldTokenA } = (await issueARes.json()) as { token: string };

    const issueBRes = await apiTokenRoute.POST(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": userB.csrfToken,
          cookie: `portal_session=${userB.sessionToken}; portal_csrf=${userB.csrfCookie}`,
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    );
    expect(issueBRes.status).toBe(200);
    const { token: tokenB } = (await issueBRes.json()) as { token: string };

    const mcpPingBody = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "ping",
    });

    // Antes da revogação: token antigo de A funciona no MCP e no REST externo
    const mcpBefore = await mcpRoute.POST(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${oldTokenA}`,
          "content-type": "application/json",
        },
        body: mcpPingBody,
      })
    );
    expect(mcpBefore.status).toBe(200);

    const restBefore = await externalJobStatusRoute.PATCH(
      new Request(`http://localhost:3000/api/v1/external/jobs/${jobId}/status`, {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${oldTokenA}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: jobId }) }
    );
    expect(restBefore.status).toBe(200);

    // Usuário A revoga todos os próprios tokens
    const revokeRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "http://localhost:3000",
          "x-csrf-token": userA.csrfToken,
          cookie: `portal_session=${userA.sessionToken}; portal_csrf=${userA.csrfCookie}`,
        },
      })
    );
    expect(revokeRes.status).toBe(200);
    const revokeJson = (await revokeRes.json()) as { revokedAt: string };
    expect(Number.isNaN(Date.parse(revokeJson.revokedAt))).toBe(false);

    // Token antigo de A retorna 401 no MCP e no REST externo
    const mcpAfter = await mcpRoute.POST(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${oldTokenA}`,
          "content-type": "application/json",
        },
        body: mcpPingBody,
      })
    );
    expect(mcpAfter.status).toBe(401);

    const restAfter = await externalJobStatusRoute.PATCH(
      new Request(`http://localhost:3000/api/v1/external/jobs/${jobId}/status`, {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${oldTokenA}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: jobId }) }
    );
    expect(restAfter.status).toBe(401);

    // Token de B não foi afetado
    const mcpB = await mcpRoute.POST(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${tokenB}`,
          "content-type": "application/json",
        },
        body: mcpPingBody,
      })
    );
    expect(mcpB.status).toBe(200);

    // Novo token de A funciona imediatamente
    const newIssueRes = await apiTokenRoute.POST(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": userA.csrfToken,
          cookie: `portal_session=${userA.sessionToken}; portal_csrf=${userA.csrfCookie}`,
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      })
    );
    expect(newIssueRes.status).toBe(200);
    const { token: newTokenA } = (await newIssueRes.json()) as { token: string };

    const mcpNew = await mcpRoute.POST(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${newTokenA}`,
          "content-type": "application/json",
        },
        body: mcpPingBody,
      })
    );
    expect(mcpNew.status).toBe(200);

    // Segunda revogação imediata (inclusive no mesmo segundo) também invalida newTokenA
    const secondRevokeRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "http://localhost:3000",
          "x-csrf-token": userA.csrfToken,
          cookie: `portal_session=${userA.sessionToken}; portal_csrf=${userA.csrfCookie}`,
        },
      })
    );
    expect(secondRevokeRes.status).toBe(200);

    const mcpAfterSecondRevoke = await mcpRoute.POST(
      new Request("http://localhost:3000/api/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${newTokenA}`,
          "content-type": "application/json",
        },
        body: mcpPingBody,
      })
    );
    expect(mcpAfterSecondRevoke.status).toBe(401);
  });

  it("linha marcadora em app.sessions nunca vale como sessão web", async () => {
    const user = await createUserAndLogin("Sessão Marcador", "revoga-marker");

    const revokeRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "http://localhost:3000",
          "x-csrf-token": user.csrfToken,
          cookie: `portal_session=${user.sessionToken}; portal_csrf=${user.csrfCookie}`,
        },
      })
    );
    expect(revokeRes.status).toBe(200);

    const markerCookie = getApiTokenRevocationMarkerToken(user.userId);
    const markerHash = getApiTokenRevocationMarkerHash(user.userId);

    // Mesmo consultando diretamente validateAndTouchSession com o hash marcador, é rejeitado
    expect(await validateAndTouchSession(appPool, markerHash)).toBeNull();

    // E via endpoint de sessão com cookie = string marcadora, também é rejeitado (401)
    const sessionRes = await sessionRoute.GET(
      new Request("http://localhost:3000/api/v1/auth/session", {
        method: "GET",
        headers: {
          cookie: `portal_session=${markerCookie}`,
        },
      })
    );
    expect(sessionRes.status).toBe(401);
  });

  it("DELETE /api/v1/me/api-token recusa requisição sem sessão, sem CSRF ou com origem inválida", async () => {
    const user = await createUserAndLogin("CSRF Revoga", "revoga-csrf");

    const noSessionRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "http://localhost:3000",
        },
      })
    );
    expect(noSessionRes.status).toBe(401);

    const noCsrfRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "http://localhost:3000",
          cookie: `portal_session=${user.sessionToken}; portal_csrf=${user.csrfCookie}`,
        },
      })
    );
    expect(noCsrfRes.status).toBe(403);

    const badOriginRes = await apiTokenRoute.DELETE(
      new Request("http://localhost:3000/api/v1/me/api-token", {
        method: "DELETE",
        headers: {
          origin: "https://evil.example",
          "x-csrf-token": user.csrfToken,
          cookie: `portal_session=${user.sessionToken}; portal_csrf=${user.csrfCookie}`,
        },
      })
    );
    expect(badOriginRes.status).toBe(403);
  });
});
