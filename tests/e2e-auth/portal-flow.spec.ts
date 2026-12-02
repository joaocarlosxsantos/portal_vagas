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

test("fluxo E2E autenticado completo: login -> /vagas (busca C#, detalhes dialog, salvar, candidatar-se) -> /candidaturas -> atualizar status -> reload", async ({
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

  // Intercepta window.open para manter o fluxo determinístico na mesma aba sem bloquear a execução
  await page.addInitScript(() => {
    window.open = () => ({ closed: false } as unknown as Window);
  });

  const email = `e2e-portal-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#PortalUI2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Dev Portal E2E");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);

  const regPromise = page.waitForResponse(
    (res) => res.url().includes("/api/v1/auth/register") && res.status() === 202
  );
  await page.getByRole("button", { name: "Criar conta" }).click();
  await regPromise;

  await page.goto("/entrar");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const loginPromise = page.waitForResponse(
    (res) => res.url().includes("/api/v1/auth/login") && res.status() === 200
  );
  await page.getByRole("button", { name: "Entrar" }).click();
  await loginPromise;

  await expect(page).toHaveURL("/vagas", { timeout: 10_000 });
  await expect(page.getByTestId("job-card").first()).toBeVisible({
    timeout: 10_000,
  });

  // Buscar por C#
  const searchResponsePromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/jobs") &&
      res.url().includes("C%23") &&
      res.status() === 200
  );
  await page
    .getByLabel("Buscar por cargo, tecnologia ou empresa")
    .fill("C#");
  await page.getByRole("button", { name: "Buscar" }).click();
  await searchResponsePromise;

  const firstCard = page.getByTestId("job-card").first();
  await expect(firstCard).toContainText(/C#|\.NET/i);

  // Abrir detalhes no <dialog> nativo e checar texto puro + aviso anti-prompt-injection
  const detailPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/jobs/") &&
      res.request().method() === "GET" &&
      res.status() === 200
  );
  await firstCard.locator(".job-card-title-btn").click();
  await detailPromise;

  const dialog = page.locator("dialog.portal-dialog[open]");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    /Descrição importada de fonte externa/i
  );
  await expect(page.getByTestId("job-detail-description")).toBeVisible();
  await page.getByRole("button", { name: "Fechar detalhes da vaga" }).click();
  await expect(dialog).toBeHidden();

  // Salvar vaga
  const savePromise = page.waitForResponse(
    (res) => res.url().includes("/saved") && res.status() === 200
  );
  await firstCard.getByRole("button", { name: "Salvar" }).click();
  await savePromise;
  await expect(firstCard.getByRole("button", { name: "Salva" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );

  // Candidatar-se (apply-click)
  const applyPromise = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  await firstCard.getByRole("button", { name: "Candidatar-se" }).click();
  await applyPromise;
  await expect(firstCard).toContainText("Link aberto");

  // Navegar para /candidaturas e mudar status para applied + reload
  await page
    .getByRole("navigation", { name: "Navegação principal" })
    .getByRole("link", { name: "Minhas Candidaturas" })
    .click();
  await expect(page).toHaveURL("/candidaturas");

  const appCard = page.getByTestId("application-card").first();
  await expect(appCard).toBeVisible({ timeout: 10_000 });

  const statusPromise = page.waitForResponse(
    (res) => res.url().includes("/status") && res.status() === 200
  );
  await appCard.getByLabel("Status:").selectOption("applied");
  await statusPromise;

  await page.reload();
  await expect(
    page.getByTestId("application-card").first().getByLabel("Status:")
  ).toHaveValue("applied");

  // Checar mobile 360x640 sem scroll horizontal em /candidaturas e /vagas
  await page.setViewportSize({ width: 360, height: 640 });
  const overflowCandidaturas = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(overflowCandidaturas).toBe(false);

  await page.goto("/vagas");
  await expect(page.getByTestId("job-card").first()).toBeVisible({
    timeout: 10_000,
  });
  const overflowVagas = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(overflowVagas).toBe(false);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
