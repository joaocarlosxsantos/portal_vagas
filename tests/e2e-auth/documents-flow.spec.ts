import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

let migratorClient: Client;
const createdEmails: string[] = [];

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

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

test.afterEach(async () => {
  if (migratorClient) {
    await migratorClient.query(
      "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot'"
    );
  }
});

test.afterAll(async () => {
  if (migratorClient) {
    if (createdEmails.length > 0) {
      await migratorClient.query(
        "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
        [createdEmails]
      );
    }
    await migratorClient.end();
  }
});

test("usuário autenticado gera currículo por vaga, edita, salva (v2), recarrega e verifica viewports", async ({
  page,
}) => {
  const email = `e2e-docs-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#Docs2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Docs E2E");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const registerResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/auth/register") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Criar conta" }).click();
  expect((await registerResponse).status()).toBe(202);

  await page.goto("/entrar");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const loginResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/auth/login") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Entrar" }).click();
  expect((await loginResponse).status()).toBe(200);
  await expect(page).toHaveURL("/vagas", { timeout: 10_000 });

  // Preenche perfil mínimo
  await page.getByRole("link", { name: "Perfil", exact: true }).click();
  await expect(page).toHaveURL("/perfil", { timeout: 10_000 });
  await page.getByLabel("Título profissional (headline)").fill("Full-Stack Engineer");
  await page.getByLabel("Ex.: TypeScript").fill("TypeScript");
  await page.getByRole("button", { name: "Adicionar skill" }).click();
  const profileSaveRes = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/profile") &&
      response.request().method() === "PUT"
  );
  await page.getByTestId("profile-save-button").click();
  expect((await profileSaveRes).status()).toBe(200);

  // Vai para /vagas, abre primeira vaga e gera currículo
  await page.getByRole("link", { name: "Vagas", exact: true }).click();
  await expect(page).toHaveURL("/vagas", { timeout: 10_000 });

  const firstCard = page.getByTestId("job-card").first();
  await expect(firstCard).toBeVisible({ timeout: 10_000 });
  await firstCard.click();

  const genButton = page.getByTestId("job-detail-generate-resume");
  await expect(genButton).toBeVisible({ timeout: 10_000 });

  const genResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/documents") &&
      response.request().method() === "POST"
  );
  await genButton.click();
  expect((await genResponse).status()).toBe(201);

  await expect(page).toHaveURL(/\/documentos\/[0-9a-f-]+$/, { timeout: 10_000 });
  await expect(page.getByTestId("document-version-badge")).toContainText("v1");
  await expect(page.getByTestId("document-printable-preview")).toContainText(
    "Usuário Docs E2E"
  );
  await expect(page.getByTestId("document-print-button")).toBeVisible();

  // Edita e salva -> v2
  await page.getByLabel("Título do documento").fill("Currículo Editado E2E");
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/documents/") &&
      response.request().method() === "PUT"
  );
  await page.getByTestId("document-save-button").click();
  expect((await saveResponse).status()).toBe(200);
  await expect(page.getByTestId("document-version-badge")).toContainText("v2");
  await expect(page.getByTestId("document-save-status")).toContainText("v2");

  // Recarrega e confirma persistência
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("Título do documento")).toHaveValue(
    "Currículo Editado E2E"
  );
  await expect(page.getByTestId("document-version-badge")).toContainText("v2");

  // Verifica ausência de overflow horizontal nos 6 viewports exigidos
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const hasOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth
    );
    expect(hasOverflow, `Overflow horizontal em ${vp.width}x${vp.height}`).toBe(
      false
    );
  }
});
