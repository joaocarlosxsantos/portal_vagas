import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { assertSafeTestTarget } from "@/db/guard";
import { closeDbPools } from "@/db/client";
import { withAuthRoute } from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";
import { handleRegisterRequest, REGISTER_ACCEPTED_MESSAGE } from "@/services/auth/register";
import {
  handleGetCsrfRequest,
  handleGetSessionRequest,
  handleLogoutRequest,
} from "@/services/auth/session";
import * as csrfRoute from "../../app/api/v1/auth/csrf/route";
import * as registerRoute from "../../app/api/v1/auth/register/route";
import * as loginRoute from "../../app/api/v1/auth/login/route";
import * as logoutRoute from "../../app/api/v1/auth/logout/route";
import * as sessionRoute from "../../app/api/v1/auth/session/route";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

const createdEmails: string[] = [];
const createdClientIps: string[] = [];

function makeTestIp(): string {
  const oct3 = Math.floor(Math.random() * 200) + 10;
  const oct4 = Math.floor(Math.random() * 200) + 10;
  const ip = `198.51.${oct3}.${oct4}`;
  createdClientIps.push(ip);
  return ip;
}

function makeEmail(prefix: string): string {
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  return email;
}

function extractSetCookies(response: Response): Map<string, string> {
  const map = new Map<string, string>();
  const getSetCookie = (response.headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const cookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  for (const line of cookies) {
    const firstPart = line.split(";", 1)[0] ?? "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      map.set(firstPart.slice(0, eqIdx), firstPart.slice(eqIdx + 1));
    }
  }
  return map;
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appPool = new Pool({
    connectionString: appTarget.url,
    max: 4,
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
});

afterAll(async () => {
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
  await closeDbPools();
  await appPool?.end();
  await migratorClient?.end();
});

describe("QA04: Auth HTTP API fluxo completo, contratos e segurança", () => {
  it("executa fluxo completo CSRF -> register 202 -> login 200 -> session 200 -> logout 204 e anti-enumeração", async () => {
    const clientIp = makeTestIp();
    const email = makeEmail("flow");
    const password = "Senha!Forte#FluxoCompleto2026";

    // 1. GET /auth/csrf
    const csrfRes = await withAuthRoute(() =>
      handleGetCsrfRequest(
        new Request("http://localhost:3000/api/v1/auth/csrf"),
        { pool: appPool, env: testEnv, clientIp }
      )
    );
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.headers.get("cache-control")).toBe("private, no-store");
    const csrfBody = (await csrfRes.json()) as {
      csrfToken: string;
      expiresAt: string;
    };
    expect(csrfBody.csrfToken.startsWith("radardev:csrf:v1.")).toBe(true);
    const anonCsrfCookie = extractSetCookies(csrfRes).get("portal_csrf");
    expect(anonCsrfCookie).toBeTruthy();

    // 2. POST /auth/register -> 202 sem auto-login
    const regReq = new Request("http://localhost:3000/api/v1/auth/register", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "x-csrf-token": csrfBody.csrfToken,
        cookie: `portal_csrf=${anonCsrfCookie}`,
      },
      body: JSON.stringify({
        name: "Ana Desenvolvedora",
        email: `  ${email.toUpperCase()} `,
        password,
      }),
    });
    const regRes = await withAuthRoute(() =>
      handleRegisterRequest(regReq, { pool: appPool, env: testEnv, clientIp })
    );
    expect(regRes.status).toBe(202);
    expect(regRes.headers.get("cache-control")).toBe("private, no-store");
    expect(extractSetCookies(regRes).has("portal_session")).toBe(false);
    expect(await regRes.json()).toEqual({
      message: REGISTER_ACCEPTED_MESSAGE,
      recoveryAvailable: false,
    });

    // Cadastro repetido com outro nome/senha devolve 202 idêntico e não sobrescreve conta
    const regDupReq = new Request("http://localhost:3000/api/v1/auth/register", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "x-csrf-token": csrfBody.csrfToken,
        cookie: `portal_csrf=${anonCsrfCookie}`,
      },
      body: JSON.stringify({
        name: "Outro Nome Malicioso",
        email,
        password: "OutraSenhaDiferente12345",
      }),
    });
    const regDupRes = await withAuthRoute(() =>
      handleRegisterRequest(regDupReq, { pool: appPool, env: testEnv, clientIp })
    );
    expect(regDupRes.status).toBe(202);
    expect(await regDupRes.json()).toEqual({
      message: REGISTER_ACCEPTED_MESSAGE,
      recoveryAvailable: false,
    });

    // 3. Login com senha errada e e-mail inexistente -> 401 genérico idêntico
    const badLoginRes = await withAuthRoute(() =>
      handleLoginRequest(
        new Request("http://localhost:3000/api/v1/auth/login", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfBody.csrfToken,
            cookie: `portal_csrf=${anonCsrfCookie}`,
          },
          body: JSON.stringify({ email, password: "SenhaErrada123456" }),
        }),
        { pool: appPool, env: testEnv, clientIp }
      )
    );
    const missingLoginRes = await withAuthRoute(() =>
      handleLoginRequest(
        new Request("http://localhost:3000/api/v1/auth/login", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfBody.csrfToken,
            cookie: `portal_csrf=${anonCsrfCookie}`,
          },
          body: JSON.stringify({
            email: `missing-${randomUUID()}@radardev.test`,
            password: "SenhaErrada123456",
          }),
        }),
        { pool: appPool, env: testEnv, clientIp }
      )
    );
    expect(badLoginRes.status).toBe(401);
    expect(missingLoginRes.status).toBe(401);
    const badErr = (await badLoginRes.json()) as { error: { code: string; message: string } };
    const missingErr = (await missingLoginRes.json()) as { error: { code: string; message: string } };
    expect(badErr.error).toEqual(missingErr.error);

    // 4. POST /auth/login válido -> 200 + cookies sessão/CSRF rotacionados
    const loginRes = await withAuthRoute(() =>
      handleLoginRequest(
        new Request("http://localhost:3000/api/v1/auth/login", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfBody.csrfToken,
            cookie: `portal_csrf=${anonCsrfCookie}`,
          },
          body: JSON.stringify({ email, password }),
        }),
        { pool: appPool, env: testEnv, clientIp }
      )
    );
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get("cache-control")).toBe("private, no-store");
    const loginCookies = extractSetCookies(loginRes);
    const sessionToken = loginCookies.get("portal_session");
    const postLoginCsrfCookie = loginCookies.get("portal_csrf");
    expect(sessionToken).toBeTruthy();
    expect(postLoginCsrfCookie).toBeTruthy();
    expect(postLoginCsrfCookie).not.toBe(anonCsrfCookie);

    const loginJson = (await loginRes.json()) as {
      user: { id: string; name: string; email: string };
      session: { expiresAt: string };
      recoveryAvailable: boolean;
    };
    expect(loginJson.user.name).toBe("Ana Desenvolvedora");
    expect(loginJson.user.email).toBe(email);
    expect(loginJson.recoveryAvailable).toBe(false);
    expect(JSON.stringify(loginJson)).not.toContain(sessionToken!);

    // 5. GET /auth/session -> 200 sem expor sessionId/token/hash
    const sessionRes = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as Record<string, unknown>;
    expect(sessionJson).toMatchObject({
      user: loginJson.user,
      recoveryAvailable: false,
      emailVerified: false,
    });
    expect("sessionId" in (sessionJson.session as object)).toBe(false);

    // 6. Token CSRF pré-login NÃO vale após login
    const replayLogoutRes = await withAuthRoute(() =>
      handleLogoutRequest(
        new Request("http://localhost:3000/api/v1/auth/logout", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfBody.csrfToken,
            cookie: `portal_session=${sessionToken}; portal_csrf=${anonCsrfCookie}`,
          },
          body: "{}",
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(replayLogoutRes.status).toBe(403);

    // 7. Obter CSRF autenticado e executar logout 204
    const authCsrfRes = await withAuthRoute(() =>
      handleGetCsrfRequest(
        new Request("http://localhost:3000/api/v1/auth/csrf", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv, clientIp }
      )
    );
    expect(authCsrfRes.status).toBe(200);
    const authCsrfBody = (await authCsrfRes.json()) as { csrfToken: string };
    const authCsrfCookie = extractSetCookies(authCsrfRes).get("portal_csrf");

    const logoutRes = await withAuthRoute(() =>
      handleLogoutRequest(
        new Request("http://localhost:3000/api/v1/auth/logout", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": authCsrfBody.csrfToken,
            cookie: `portal_session=${sessionToken}; portal_csrf=${authCsrfCookie}`,
          },
          body: "{}",
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(logoutRes.status).toBe(204);
    expect(logoutRes.headers.get("cache-control")).toBe("private, no-store");

    // Sessão antiga não funciona mais após logout
    const afterLogoutSession = await withAuthRoute(() =>
      handleGetSessionRequest(
        new Request("http://localhost:3000/api/v1/auth/session", {
          headers: { cookie: `portal_session=${sessionToken}` },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(afterLogoutSession.status).toBe(401);

    // Logout repetido com pré-sessão válida é idempotente (204)
    const repeatLogout = await withAuthRoute(() =>
      handleLogoutRequest(
        new Request("http://localhost:3000/api/v1/auth/logout", {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": csrfBody.csrfToken,
            cookie: `portal_csrf=${anonCsrfCookie}`,
          },
          body: "{}",
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(repeatLogout.status).toBe(204);
  }, 30_000);

  it("retorna 405/Allow nos métodos não previstos e 503 se role privilegiada ou DB indisponível", async () => {
    const r405Csrf = csrfRoute.POST();
    expect(r405Csrf.status).toBe(405);
    expect(r405Csrf.headers.get("allow")).toContain("GET");
    expect(r405Csrf.headers.get("cache-control")).toBe("private, no-store");

    expect(registerRoute.GET().status).toBe(405);
    expect(loginRoute.DELETE().status).toBe(405);
    expect(logoutRoute.PUT().status).toBe(405);
    expect(sessionRoute.PATCH().status).toBe(405);

    // Role privilegiada (migrator/owner) deve ser bloqueada com 503
    const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");
    const ownerPool = new Pool({
      connectionString: migTarget.url,
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    try {
      const resOwner = await withAuthRoute(() =>
        handleGetSessionRequest(
          new Request("http://localhost:3000/api/v1/auth/session"),
          { pool: ownerPool, env: testEnv }
        )
      );
      expect(resOwner.status).toBe(503);
    } finally {
      await ownerPool.end();
    }

    // DB indisponível fecha auth com 503 (nunca vira sessão anônima bem-sucedida)
    const downPool = new Pool({
      connectionString: "postgres://radardev_test_app:x@127.0.0.1:1/radardev_test",
      max: 1,
      connectionTimeoutMillis: 1000,
    });
    try {
      const resDown = await withAuthRoute(() =>
        handleGetSessionRequest(
          new Request("http://localhost:3000/api/v1/auth/session"),
          { pool: downPool, env: testEnv }
        )
      );
      expect(resDown.status).toBe(503);
    } finally {
      await downPool.end();
    }
  });
});
