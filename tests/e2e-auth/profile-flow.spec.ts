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

test("usuário autenticado preenche, salva, recarrega /perfil e vê os dados persistidos", async ({
  page,
}) => {
  const email = `e2e-perfil-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#Perfil2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Perfil E2E");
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

  await page.getByRole("link", { name: "Perfil", exact: true }).click();
  await expect(page).toHaveURL("/perfil", { timeout: 10_000 });

  await page.getByLabel("Título profissional (headline)").fill("Senior Backend Engineer");
  await page.getByLabel("Localidade").fill("São Paulo, BR");
  await page
    .getByLabel("Resumo profissional")
    .fill("Engenheiro de software com experiência em TypeScript e Postgres 18.");
  await page.getByLabel("GitHub").fill("https://github.com/radardev-e2e");

  await page.getByLabel("Ex.: TypeScript").fill("TypeScript");
  await page.getByLabel("Anos (opc.)").fill("6");
  await page.getByRole("button", { name: "Adicionar skill" }).click();

  await page.getByRole("button", { name: "Adicionar experiência" }).click();
  await page.getByLabel("Cargo").fill("Tech Lead");
  await page.getByLabel("Empresa").fill("Acme Corp");
  await page.getByLabel("Início").fill("2022-01");

  await expect(page.getByTestId("profile-strength-score")).toContainText(
    "100%"
  );

  const saveResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/me/profile") &&
      response.request().method() === "PUT"
  );
  await page.getByTestId("profile-save-button").click();
  expect((await saveResponse).status()).toBe(200);
  await expect(page.getByTestId("profile-save-status")).toContainText(
    "Perfil salvo com sucesso."
  );

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(
    page.getByLabel("Título profissional (headline)")
  ).toHaveValue("Senior Backend Engineer");
  await expect(page.getByLabel("Localidade")).toHaveValue("São Paulo, BR");
  await expect(page.getByLabel("GitHub")).toHaveValue(
    "https://github.com/radardev-e2e"
  );
  await expect(page.getByText("TypeScript · 6a")).toBeVisible();
  await expect(page.getByLabel("Cargo")).toHaveValue("Tech Lead");
  await expect(page.getByTestId("profile-strength-score")).toContainText(
    "100%"
  );

  await page.setViewportSize({ width: 360, height: 640 });
  const hasOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(hasOverflow).toBe(false);
});
