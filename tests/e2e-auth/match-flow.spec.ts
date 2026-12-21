import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

let migratorClient: Client;
const createdEmails: string[] = [];
const createdSourceIds: string[] = [];
const createdJobIds: string[] = [];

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

  const sourceId = randomUUID();
  const jobId = randomUUID();
  const scopeKey = `match_e2e_${randomUUID().slice(0, 8)}`;
  createdSourceIds.push(sourceId);
  createdJobIds.push(jobId);

  await migratorClient.query(
    `INSERT INTO app.job_sources (
       id, key, tenant, scope_key, adapter_type, trusted_hosts, enabled,
       ttl_seconds, permission_status, last_success_at
     ) VALUES ($1::uuid, $2, '', $3, 'http_json', ARRAY['boards.greenhouse.io'], true, 7200, 'owner_approved', now())`,
    [sourceId, `qa_match_${scopeKey}`, scopeKey]
  );

  await migratorClient.query(
    `INSERT INTO app.jobs (
       id, primary_source_id, canonical_url, title, company, description_text,
       stack_tags, contract_type, work_mode, seniority, country, location,
       eligible_countries, salary_period, published_at, is_active, content_hash
     ) VALUES (
       $1::uuid, $2::uuid, $3, $4,
       'Match QA Ltda', 'Vaga para atuar com TypeScript, Node.js e Docker.',
       ARRAY['TypeScript', 'Node.js', 'Docker'], 'clt', 'remote', 'senior',
       'BR', 'Remoto', ARRAY['BR'], 'unknown', now(), true, $5
     )`,
    [
      jobId,
      sourceId,
      `https://boards.greenhouse.io/match-e2e/jobs/${jobId}`,
      `Pessoa Desenvolvedora Match E2E ${scopeKey}`,
      randomUUID(),
    ]
  );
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
    if (createdJobIds.length > 0) {
      await migratorClient.query(
        "DELETE FROM app.jobs WHERE id = ANY($1::uuid[])",
        [createdJobIds]
      );
    }
    if (createdSourceIds.length > 0) {
      await migratorClient.query(
        "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
        [createdSourceIds]
      );
    }
    if (createdEmails.length > 0) {
      await migratorClient.query(
        "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
        [createdEmails]
      );
    }
    await migratorClient.end();
  }
});

test("exibe link para /perfil quando vazio e selo de match + lacunas após preencher perfil em 6 viewports", async ({
  page,
}) => {
  const email = `e2e-match-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#Match2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Match E2E");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const registerRes = page.waitForResponse(
    (r) =>
      r.url().includes("/api/v1/auth/register") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Criar conta" }).click();
  expect((await registerRes).status()).toBe(202);

  await page.goto("/entrar");
  await page.getByLabel(/E-mail/).fill(email);
  await page.getByLabel(/^Senha/).fill(password);
  const loginRes = page.waitForResponse(
    (r) =>
      r.url().includes("/api/v1/auth/login") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Entrar" }).click();
  expect((await loginRes).status()).toBe(200);
  await expect(page).toHaveURL("/vagas", { timeout: 10_000 });

  // Abre a vaga fixture com perfil vazio -> deve mostrar dica com link para /perfil
  const jobTitle = page.getByText(/Pessoa Desenvolvedora Match E2E/).first();
  await expect(jobTitle).toBeVisible({ timeout: 10_000 });
  await jobTitle.click();

  await expect(page.getByTestId("job-match-empty")).toBeVisible({
    timeout: 10_000,
  });
  await page.getByTestId("job-match-profile-link").click();
  await expect(page).toHaveURL("/perfil", { timeout: 10_000 });

  // Preenche o perfil com TypeScript e Node (sem Docker)
  await page
    .getByLabel("Título profissional (headline)")
    .fill("Senior Backend Engineer");
  await page.getByLabel("Ex.: TypeScript").fill("ts");
  await page.getByLabel("Anos (opc.)").fill("5");
  await page.getByRole("button", { name: "Adicionar skill" }).click();

  await page.getByLabel("Ex.: TypeScript").fill("node");
  await page.getByLabel("Anos (opc.)").fill("4");
  await page.getByRole("button", { name: "Adicionar skill" }).click();

  const saveRes = page.waitForResponse(
    (r) =>
      r.url().includes("/api/v1/me/profile") && r.request().method() === "PUT"
  );
  await page.getByTestId("profile-save-button").click();
  expect((await saveRes).status()).toBe(200);

  await page.goto("/vagas");
  const jobTitleAfter = page.getByText(/Pessoa Desenvolvedora Match E2E/).first();
  await expect(jobTitleAfter).toBeVisible({ timeout: 10_000 });
  await jobTitleAfter.click();

  await expect(page.getByTestId("job-match-card")).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByTestId("job-match-score-badge")).toContainText("%");
  await expect(page.getByTestId("job-match-gaps")).toContainText("Docker");

  // Verifica layout sem overflow horizontal nos 6 viewports exigidos
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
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
