import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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

test("usuário autenticado exporta e apaga perfil e documentos em /perfil mantendo a conta", async ({
  page,
}) => {
  const email = `e2e-dados-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#Dados2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Dados E2E");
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

  // Preenche e salva perfil
  await page.getByRole("link", { name: "Perfil", exact: true }).click();
  await expect(page).toHaveURL("/perfil", { timeout: 10_000 });

  await page
    .getByLabel("Título profissional (headline)")
    .fill("Principal Platform Engineer");
  await page
    .getByLabel("Resumo profissional")
    .fill("Experiência em sistemas distribuídos e segurança.");
  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/profile") &&
      response.request().method() === "PUT"
  );
  await page.getByTestId("profile-save-button").click();
  expect((await saveResponse).status()).toBe(200);

  // Cria um documento geral em /documentos
  await page.goto("/documentos");
  const createDocResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/documents") &&
      response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Novo currículo geral" }).click();
  expect((await createDocResponse).status()).toBe(201);

  // Volta para /perfil e verifica seção Meus dados em múltiplas larguras
  await page.goto("/perfil");
  const myDataSection = page.getByTestId("profile-my-data-section");
  await expect(myDataSection).toBeVisible();

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
    { width: 360, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  // Exporta JSON
  const [download, exportRes] = await Promise.all([
    page.waitForEvent("download"),
    page.waitForResponse(
      (response) =>
        response.url().includes("/api/v1/me/data/export") &&
        response.request().method() === "GET"
    ),
    page.getByTestId("profile-export-data-button").click(),
  ]);
  expect(exportRes.status()).toBe(200);
  expect(download.suggestedFilename()).toBe("radardev-meus-dados.json");

  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const exportedJson = JSON.parse(await readFile(downloadPath!, "utf8")) as {
    profile: { headline: string };
    documents: Array<{ kind: string }>;
  };
  expect(exportedJson.profile.headline).toBe("Principal Platform Engineer");
  expect(exportedJson.documents.length).toBeGreaterThanOrEqual(1);

  // Abre diálogo de confirmação para apagar
  await page.getByTestId("profile-open-delete-dialog-button").click();
  const dialog = page.getByTestId("profile-delete-data-dialog");
  await expect(dialog).toBeVisible();

  const confirmBtn = page.getByTestId("profile-delete-confirm-button");
  await expect(confirmBtn).toBeDisabled();

  await page.getByTestId("profile-delete-confirm-input").fill("apagar");
  await expect(confirmBtn).toBeDisabled();

  await page.getByTestId("profile-delete-confirm-input").fill("APAGAR");
  await expect(confirmBtn).toBeEnabled();

  const deleteResPromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/data") &&
      response.request().method() === "DELETE"
  );
  await confirmBtn.click();
  expect((await deleteResPromise).status()).toBe(200);
  await expect(page.getByTestId("profile-data-status")).toContainText(
    "Perfil e documentos apagados. Sua conta foi mantida."
  );

  // Recarrega /perfil: conta continua autenticada, perfil vazio
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL("/perfil");
  await expect(page.getByLabel("Título profissional (headline)")).toHaveValue(
    ""
  );

  // Documentos também foram apagados
  await page.goto("/documentos");
  await expect(page.getByText("Nenhum documento gerado ainda")).toBeVisible();
});
