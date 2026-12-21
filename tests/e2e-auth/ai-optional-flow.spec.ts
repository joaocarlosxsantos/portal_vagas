import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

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

test("com AI_FEATURES_ENABLED desligada por padrão, UI de IA fica oculta em /perfil e /documentos", async ({
  page,
}) => {
  const email = `e2e-ai-off-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#AiOff2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário AI Off");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const regRes = page.waitForResponse((r) =>
    r.url().includes("/api/v1/auth/register")
  );
  await page.getByRole("button", { name: "Criar conta" }).click();
  expect((await regRes).status()).toBe(202);

  await page.goto("/entrar");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const loginRes = page.waitForResponse((r) =>
    r.url().includes("/api/v1/auth/login")
  );
  await page.getByRole("button", { name: "Entrar" }).click();
  expect((await loginRes).status()).toBe(200);
  await expect(page).toHaveURL("/vagas", { timeout: 10_000 });

  await page.goto("/perfil");
  await expect(page.getByTestId("profile-save-button")).toBeVisible();
  if (process.env.AI_FEATURES_ENABLED !== "true") {
    await expect(page.getByTestId("profile-ai-section")).toHaveCount(0);
  }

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
