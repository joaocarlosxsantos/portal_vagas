import { randomUUID } from "node:crypto";
import { expect, test, type Route } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

let migratorClient: Client;
const createdEmails: string[] = [];

test.beforeAll(async () => {
  const migTarget = assertSafeTestTarget(
    process.env,
    "TEST_DATABASE_MIGRATION_URL"
  );
  migratorClient = new Client({
    connectionString: migTarget.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");
});

test.afterAll(async () => {
  if (createdEmails.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails]
    );
  }
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
  await migratorClient?.end();
});

test("fluxo E2E autenticado real em radardev_test: cadastro 202 -> login 200 -> Acesso confirmado -> /vagas -> reload -> logout", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const email = `e2e-auth-${randomUUID()}@example.invalid`;
  createdEmails.push(email);
  const password = "Senha!Forte#E2EPlaywright2026";

  // 1. Cadastro -> 202 sem auto-login nem "Acesso confirmado"
  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Sintético E2E");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);

  const regResponsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/auth/register") &&
      res.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Criar conta" }).click();
  const regResponse = await regResponsePromise;
  expect(regResponse.status()).toBe(202);

  await expect(
    page.getByText("Cadastro recebido", { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText("Cadastro recebido. Acesse com seu e-mail e senha.")
  ).toBeVisible();
  await expect(page.getByText("Acesso confirmado")).toHaveCount(0);

  // Sem sessão ativa: /vagas ainda redireciona para /entrar
  await page.goto("/vagas");
  await expect(page).toHaveURL("/entrar?next=/vagas");

  // 2. Login -> 200 -> "Acesso confirmado" -> /vagas
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);

  let releaseInitialJobs!: () => void;
  const initialJobsGate = new Promise<void>((resolve) => {
    releaseInitialJobs = resolve;
  });
  let interceptedInitialJobs = false;
  const initialJobsRouteHandler = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (
      !interceptedInitialJobs &&
      req.method() === "GET" &&
      url.pathname === "/api/v1/jobs"
    ) {
      interceptedInitialJobs = true;
      await initialJobsGate;
    }
    await route.continue();
  };
  await page.route("**/api/v1/jobs**", initialJobsRouteHandler);

  try {
    const loginResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/v1/auth/login") &&
        res.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Entrar" }).click();
    const loginResponse = await loginResponsePromise;
    expect(loginResponse.status()).toBe(200);

    await expect(page.getByText("Acesso confirmado")).toBeVisible();
    await expect(page).toHaveURL("/vagas", { timeout: 10_000 });
    await expect(
      page.getByRole("heading", { level: 1, name: "Explorar vagas" })
    ).toBeVisible();
    await expect(page.getByTestId("vaga-skeleton")).toHaveCount(5);

    const initialJobsResponsePromise = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === "/api/v1/jobs" &&
        res.request().method() === "GET"
    );
    releaseInitialJobs();
    const initialJobsResponse = await initialJobsResponsePromise;
    expect(initialJobsResponse.status()).toBe(200);
  } finally {
    releaseInitialJobs();
    await page.unroute("**/api/v1/jobs**", initialJobsRouteHandler);
  }

  // Reload preserva sessão real no servidor sem erros de console/hidratação
  await page.reload();
  await expect(page).toHaveURL("/vagas");
  await expect(
    page.getByRole("heading", { level: 1, name: "Explorar vagas" })
  ).toBeVisible();
  await expect(page.getByTestId("logout-button").first()).toBeVisible();
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  const simulatedLogoutErrorsStart = consoleErrors.length;

  // 3a. Falha 503 no logout: mantém /vagas, exibe role="alert" acessível, reabilita botão e não encerra sessão
  await page.route("**/api/v1/auth/logout", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "service_unavailable",
          message: "Serviço temporariamente indisponível.",
        },
        requestId: "e2e-503",
      }),
    });
  });

  const logoutBtn = page.getByTestId("logout-button").first();
  await logoutBtn.click();
  await expect(page).toHaveURL("/vagas");
  await expect(page.getByTestId("logout-error").first()).toBeVisible();
  await expect(page.getByTestId("logout-error").first()).toHaveAttribute(
    "role",
    "alert"
  );
  await expect(page.getByTestId("logout-error").first()).toContainText(
    /Tente novamente/i
  );
  await expect(logoutBtn).toBeEnabled();
  await page.unroute("**/api/v1/auth/logout");

  // 3b. Falha 403 csrf_invalid após esgotar renovação única: no máx. 2 POSTs, sem navegar, e sem overflow nos 6 viewports Light/Dark
  let csrf403Attempts = 0;
  await page.route("**/api/v1/auth/logout", async (route) => {
    csrf403Attempts += 1;
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "csrf_invalid",
          message: "Token CSRF inválido.",
        },
        requestId: "e2e-403",
      }),
    });
  });
  await logoutBtn.click();
  await expect(page.getByTestId("logout-error").first()).toContainText(
    /Tente novamente/i
  );
  expect(csrf403Attempts).toBe(2);
  await expect(page).toHaveURL("/vagas");
  await expect(logoutBtn).toBeEnabled();

  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.unroute("**/api/v1/auth/logout");

  // 3c. Erro de rede no logout: mantém /vagas, exibe aviso e permite nova tentativa
  await page.route("**/api/v1/auth/logout", async (route) => {
    await route.abort("failed");
  });
  await logoutBtn.click();
  await expect(page.getByTestId("logout-error").first()).toContainText(
    /Falha de conexão/i
  );
  await expect(page).toHaveURL("/vagas");
  await expect(logoutBtn).toBeEnabled();
  await page.unroute("**/api/v1/auth/logout");

  // 3d. Nova tentativa bem-sucedida -> 204 real -> revoga sessão no banco e navega para /entrar
  const logoutResponsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/auth/logout") &&
      res.request().method() === "POST"
  );
  await logoutBtn.click();
  const logoutResponse = await logoutResponsePromise;
  expect(logoutResponse.status()).toBe(204);
  await expect(page).toHaveURL("/entrar", { timeout: 10_000 });

  const sessionCheck = await page.request.get("/api/v1/auth/session");
  expect(sessionCheck.status()).toBe(401);

  await page.goto("/vagas");
  await expect(page).toHaveURL("/entrar?next=/vagas");

  const unexpectedPostErrors = consoleErrors
    .slice(simulatedLogoutErrorsStart)
    .filter((msg) => !msg.startsWith("Failed to load resource:"));
  expect(unexpectedPostErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
