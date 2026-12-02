import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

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

  // Reload preserva sessão real no servidor
  await page.reload();
  await expect(page).toHaveURL("/vagas");
  await expect(page.getByText(email)).toBeVisible();

  // 3. Logout -> 204 -> acesso direto a /vagas exige login novamente
  const logoutResponsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/auth/logout") &&
      res.request().method() === "POST"
  );
  await page.getByTestId("logout-button").first().click();
  const logoutResponse = await logoutResponsePromise;
  expect(logoutResponse.status()).toBe(204);
  await expect(page).toHaveURL("/entrar", { timeout: 10_000 });

  await page.goto("/vagas");
  await expect(page).toHaveURL("/entrar?next=/vagas");

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
