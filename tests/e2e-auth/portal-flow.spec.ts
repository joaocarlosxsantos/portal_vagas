import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { FIXTURE_JOB_SOURCES } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

let migratorClient: Client;
const createdEmails: string[] = [];
const createdJobIds: string[] = [];
let originalJobSources: Array<{
  id: string;
  enabled: boolean;
  last_success_at: Date | null;
}> = [];
const fixtureSourceIds = FIXTURE_JOB_SOURCES.map((source) => source.id);
const createdSourceIds: string[] = [];
let baselineSourceId: string;

async function clearTransientRateLimitBuckets(): Promise<void> {
  if (!migratorClient) {
    return;
  }
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot'"
  );
}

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

  const snapshotResult = await migratorClient.query<{
    id: string;
    enabled: boolean;
    last_success_at: Date | null;
  }>(
    "SELECT id, enabled, last_success_at FROM app.job_sources WHERE id = ANY($1::uuid[])",
    [fixtureSourceIds]
  );
  originalJobSources = snapshotResult.rows;

  await migratorClient.query(
    `UPDATE app.job_sources
     SET enabled = true,
         last_success_at = CASE
           WHEN last_success_at IS NOT NULL AND last_success_at < now() - interval '6 days' THEN now()
           ELSE last_success_at
         END
     WHERE id = ANY($1::uuid[])`,
    [fixtureSourceIds]
  );

  const sourceId = randomUUID();
  baselineSourceId = sourceId;
  const jobId = randomUUID();
  const scopeKey = `e2e_${randomUUID().slice(0, 8)}`;
  const canonicalUrl = `https://boards.greenhouse.io/e2e-fixture/jobs/${jobId}`;
  createdSourceIds.push(sourceId);
  createdJobIds.push(jobId);
  await migratorClient.query(
    `INSERT INTO app.job_sources (
       id, key, tenant, scope_key, adapter_type, trusted_hosts, enabled,
       ttl_seconds, permission_status, last_success_at
     ) VALUES ($1::uuid, $2, '', $3, 'http_json', ARRAY['boards.greenhouse.io'], true, 7200, 'owner_approved', now())`,
    [sourceId, `qa_e2e_${scopeKey}`, scopeKey]
  );
  await migratorClient.query(
    `INSERT INTO app.jobs (
       id, primary_source_id, canonical_url, title, company, description_text,
       stack_tags, contract_type, work_mode, seniority, country, location,
       eligible_countries, salary_period, published_at, is_active, content_hash
     ) VALUES (
       $1::uuid, $2::uuid, $3, $4,
       'Empresa E2E', 'Vaga fixture para testes autenticados de candidatura.',
       ARRAY['C#', '.NET', 'ReactJS', 'TypeScript'], 'clt', 'remote', 'mid',
       'BR', 'Remoto', ARRAY['BR'], 'unknown', now(), true, $5
     )`,
    [jobId, sourceId, canonicalUrl, `Pessoa Desenvolvedora Backend C# E2E ${scopeKey}`, randomUUID()]
  );
  await migratorClient.query(
    `INSERT INTO app.job_source_listings (
       job_id, source_id, external_id, canonical_url, application_url,
       attribution_text, attribution_url, link_rel_policy, active
     ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, 'Fonte E2E', $4, 'noopener_noreferrer', true)`,
    [jobId, sourceId, jobId, canonicalUrl, `https://apply.e2e.invalid/jobs/${jobId}`]
  );
});

test.beforeEach(async () => {
  await clearTransientRateLimitBuckets();
});

test.afterEach(async () => {
  await clearTransientRateLimitBuckets();
});

test.afterAll(async () => {
  if (createdEmails.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails]
    );
  }
  if (createdJobIds.length > 0) {
    await migratorClient.query(
      "DELETE FROM app.job_source_listings WHERE job_id = ANY($1::uuid[])",
      [createdJobIds]
    );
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
  for (const row of originalJobSources) {
    await migratorClient.query(
      "UPDATE app.job_sources SET enabled = $2, last_success_at = $3 WHERE id = $1::uuid",
      [row.id, row.enabled, row.last_success_at]
    );
  }
  await clearTransientRateLimitBuckets();
  await migratorClient?.end();
});

test("fluxo E2E autenticado completo: login -> /vagas (busca C#, detalhes dialog, salvar, candidatar-se) -> /candidaturas -> atualizar status -> reload", async ({
  page,
}) => {
  test.setTimeout(90_000);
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
  await page.context().route(/^https:/, (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>vaga de teste</title>" })
  );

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
  const applyDetailPromise = page.waitForResponse(
    (res) =>
      res.url().includes("/api/v1/jobs/") &&
      res.request().method() === "GET" &&
      res.status() === 200
  );
  await firstCard.locator(".job-card-title-btn").click();
  await applyDetailPromise;

  const detailPanel = page.getByTestId("job-detail-panel");
  await expect(detailPanel).toBeVisible();
  await expect(detailPanel).toContainText(
    /Descrição importada de fonte externa/i
  );
  await expect(page.getByTestId("job-detail-description")).toBeVisible();
  await page.getByRole("button", { name: "Fechar detalhes da vaga" }).click();
  await expect(detailPanel).toBeHidden();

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
  const appliedJobTitle = (await firstCard.locator(".job-card-title-btn").textContent())?.trim();
  const applyPromise = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  const applyLink = firstCard.getByRole("link", { name: "Candidatar-se" });
  await expect(applyLink).toHaveAttribute("rel", /noopener/);
  await expect(applyLink).toHaveAttribute("rel", /noreferrer/);
  await expect(applyLink).toHaveAttribute("referrerpolicy", "no-referrer");
  const popupPromise = page.waitForEvent("popup");
  await applyLink.click();
  await applyPromise;
  const applyPopup = await popupPromise;
  await expect.poll(() => new URL(applyPopup.url()).protocol).toBe("https:");
  expect(await applyPopup.evaluate(() => window.opener === null)).toBe(true);
  await expect(page.getByText(/navegador bloqueou o popup/i)).toHaveCount(0);
  await expect(firstCard).toContainText("Link aberto");

  const detailPromise = page.waitForResponse(
    (res) => res.url().includes("/api/v1/jobs/") && res.request().method() === "GET" && res.status() === 200
  );
  await firstCard.locator(".job-card-title-btn").click();
  await detailPromise;
  const detailApplyResponse = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  const detailPopupPromise = page.waitForEvent("popup");
  await page.getByTestId("job-detail-panel").getByRole("link", { name: "Candidatar-se" }).click();
  const detailPopup = await detailPopupPromise;
  await detailApplyResponse;
  await expect.poll(() => new URL(detailPopup.url()).protocol).toBe("https:");
  expect(await detailPopup.evaluate(() => window.opener === null)).toBe(true);
  await page.getByRole("button", { name: "Fechar detalhes da vaga" }).click();

  // Navegar para /candidaturas e mudar status para applied + reload
  await page
    .getByRole("navigation", { name: "Navegação principal" })
    .getByRole("link", { name: "Candidaturas", exact: true })
    .click();
  await expect(page).toHaveURL("/candidaturas");

  const appCard = page.getByTestId("application-card").first();
  await expect(appCard).toBeVisible({ timeout: 10_000 });

  const historyApplyResponse = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  const historyPopupPromise = page.waitForEvent("popup");
  await appCard.getByRole("link", { name: "Abrir vaga" }).click();
  const historyPopup = await historyPopupPromise;
  await historyApplyResponse;
  await expect.poll(() => new URL(historyPopup.url()).protocol).toBe("https:");
  expect(await historyPopup.evaluate(() => window.opener === null)).toBe(true);

  const statusPromise = page.waitForResponse(
    (res) => res.url().includes("/status") && res.status() === 200
  );
  await appCard.getByLabel("Status:").selectOption("applied");
  await statusPromise;

  await page.reload();
  await expect(
    page.getByTestId("application-card").first().getByLabel("Status:")
  ).toHaveValue("applied");

  const appliedQuery = appliedJobTitle ?? "C#";
  const initialVagasLoadPromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/v1/jobs" && res.status() === 200
  );
  await page.goto("/vagas");
  await initialVagasLoadPromise;

  const searchAppliedTitlePromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/v1/jobs" &&
      new URL(res.url()).searchParams.get("q") === appliedQuery &&
      res.status() === 200
  );
  await page
    .getByLabel("Buscar por cargo, tecnologia ou empresa")
    .fill(appliedQuery);
  await page.getByRole("button", { name: "Buscar" }).click();
  await searchAppliedTitlePromise;
  await expect(page.getByTestId("job-card")).toHaveCount(0);

  await page.goto("/candidaturas");
  const applicationCard = page.getByTestId("application-card").first();
  await expect(applicationCard).toBeVisible();
  const unmarkPromise = page.waitForResponse(
    (res) => res.url().includes("/status") && res.status() === 200
  );
  await applicationCard.getByLabel("Status:").selectOption("none");
  await unmarkPromise;
  const restoredInitialLoadPromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === "/api/v1/jobs" && res.status() === 200
  );
  await page.goto("/vagas");
  await restoredInitialLoadPromise;

  const restoredSearchPromise = page.waitForResponse(
    (res) =>
      new URL(res.url()).pathname === "/api/v1/jobs" &&
      new URL(res.url()).searchParams.get("q") === appliedQuery &&
      res.status() === 200
  );
  await page
    .getByLabel("Buscar por cargo, tecnologia ou empresa")
    .fill(appliedQuery);
  await page.getByRole("button", { name: "Buscar" }).click();
  await restoredSearchPromise;
  await expect(page.getByTestId("job-card").getByRole("button", { name: appliedQuery, exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileApplyResponse = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  const mobilePopupPromise = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Candidatar-se" }).click();
  const mobilePopup = await mobilePopupPromise;
  await mobileApplyResponse;
  await expect.poll(() => new URL(mobilePopup.url()).protocol).toBe("https:");
  expect(await mobilePopup.evaluate(() => window.opener === null)).toBe(true);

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

test("navegação externa com popup bloqueado (window.open = null) e falha de tracking assíncrono em /apply-click", async ({
  page,
}) => {
  test.setTimeout(90_000);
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

  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.context().route(/^https:/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<!doctype html><title>vaga de teste</title>",
    })
  );

  const email = `e2e-popup-blocked-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#PortalUI2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Dev Popup Bloqueado");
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
  const cards = page.getByTestId("job-card");
  await expect(cards.first()).toBeVisible({ timeout: 10_000 });

  // 1. Popup bloqueado (window.open = null): link nativo abre na 1ª tentativa e registra tracking
  const firstCard = cards.nth(0);
  const applyPromise = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 200
  );
  const popupPromise = page.waitForEvent("popup");
  await firstCard.getByRole("link", { name: "Candidatar-se" }).click();
  await applyPromise;
  const firstPopup = await popupPromise;
  await expect.poll(() => new URL(firstPopup.url()).protocol).toBe("https:");
  expect(await firstPopup.evaluate(() => window.opener === null)).toBe(true);
  await expect(page.getByText(/navegador bloqueou o popup/i)).toHaveCount(0);
  await expect(firstCard).toContainText("Link aberto");

  // 2. Falha no tracking assíncrono (503): navegação externa ainda acontece, mas status não muda para Link aberto
  const secondCard = cards.nth(1);
  await expect(secondCard).toBeVisible();
  await page.route("**/api/v1/me/jobs/*/apply-click", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "db_down", message: "Tracking indisponível no momento." },
      }),
    })
  );

  const failedApplyPromise = page.waitForResponse(
    (res) => res.url().includes("/apply-click") && res.status() === 503
  );
  const failedTrackingPopupPromise = page.waitForEvent("popup");
  await secondCard.getByRole("link", { name: "Candidatar-se" }).click();
  await failedApplyPromise;
  await expect(page.getByText("Serviço temporariamente indisponível.")).toBeVisible();
  const secondPopup = await failedTrackingPopupPromise;
  await expect.poll(() => new URL(secondPopup.url()).protocol).toBe("https:");
  expect(await secondPopup.evaluate(() => window.opener === null)).toBe(true);
  await expect(secondCard).not.toContainText("Link aberto");

  expect(
    consoleErrors.filter((err) => !err.includes("503 (Service Unavailable)"))
  ).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("paginação Carregar mais mantém posted_after idêntico ao avançar relógio e reinicia geração ao trocar período", async ({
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

  // Controla Date.now no navegador para simular passagem determinística de tempo entre pág. 1 e Carregar mais
  await page.addInitScript(() => {
    const win = window as unknown as {
      __clockOffsetMs?: number;
      __advanceClockMs?: (ms: number) => void;
    };
    win.__clockOffsetMs = 0;
    const realDateNow = Date.now.bind(Date);
    Date.now = () => realDateNow() + (win.__clockOffsetMs ?? 0);
    win.__advanceClockMs = (ms: number) => {
      win.__clockOffsetMs = (win.__clockOffsetMs ?? 0) + ms;
    };
  });

  const batchTag = randomUUID().slice(0, 8);
  const batchJobIds: string[] = [];
  const gupySourceId = baselineSourceId;
  const basePublishedMs = Date.now() - 2 * 3600_000;

  try {
    for (let i = 1; i <= 24; i += 1) {
      const jobId = randomUUID();
      batchJobIds.push(jobId);
      createdJobIds.push(jobId);
      const publishedAt = new Date(basePublishedMs - i * 60_000).toISOString();
      const canonicalUrl = `https://example.invalid/jobs/cto06b-${batchTag}-${i}`;
      const title = `CTO06B Vaga ${batchTag} #${String(i).padStart(2, "0")}`;

      await migratorClient.query(
        `INSERT INTO app.jobs (
          id, primary_source_id, canonical_url, title, company, description_text,
          stack_tags, contract_type, work_mode, seniority, country, location,
          eligible_countries, salary_min, salary_max, currency, salary_period,
          published_at, expires_at, is_active, content_hash
        ) VALUES (
          $1::uuid, $2::uuid, $3, $4, 'RadarDev QA Co', $5,
          ARRAY['typescript', 'react']::text[], 'clt', 'remote', 'junior', 'BR', 'Remoto BR',
          ARRAY['BR']::text[], 6000, 9000, 'BRL', 'month',
          $6::timestamptz, NULL, true, $7
        )`,
        [
          jobId,
          gupySourceId,
          canonicalUrl,
          title,
          `Descrição sintética para validação de paginação por cursor ${batchTag} item ${i}.`,
          publishedAt,
          `hash-${batchTag}-${i}`,
        ]
      );

      await migratorClient.query(
        `INSERT INTO app.job_source_listings (
          job_id, source_id, external_id, canonical_url, application_url,
          attribution_text, attribution_url, link_rel_policy, active
        ) VALUES (
          $1::uuid, $2::uuid, $3, $4, $4,
          'Publicado via Gupy', NULL, 'noopener_noreferrer', true
        )`,
        [jobId, gupySourceId, `ext-${batchTag}-${i}`, canonicalUrl]
      );
    }

    const email = `e2e-cursor-${randomUUID()}@radardev.test`;
    createdEmails.push(email);
    const password = "Senha!Forte#PortalCursor2026";

    await page.goto("/cadastro");
    await page.getByLabel(/Nome completo/).fill("Dev Cursor E2E");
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

    const recordedRequests: Array<{
      postedAfter: string | null;
      cursor: string | null;
      q: string | null;
      status: number;
    }> = [];

    page.on("response", (res) => {
      const reqUrl = new URL(res.url());
      if (reqUrl.pathname === "/api/v1/jobs") {
        recordedRequests.push({
          postedAfter: reqUrl.searchParams.get("posted_after"),
          cursor: reqUrl.searchParams.get("cursor"),
          q: reqUrl.searchParams.get("q"),
          status: res.status(),
        });
      }
    });

    // Filtra pelo lote sintético + período relativo 7d para garantir hasMore=true determinístico
    const searchQueryPromise = page.waitForResponse((res) => {
      const u = new URL(res.url());
      return (
        u.pathname === "/api/v1/jobs" &&
        u.searchParams.get("q") === batchTag &&
        res.status() === 200
      );
    });
    await page
      .getByLabel("Buscar por cargo, tecnologia ou empresa")
      .fill(batchTag);
    await page.getByRole("button", { name: "Buscar" }).click();
    await searchQueryPromise;

    const periodPage1Promise = page.waitForResponse((res) => {
      const u = new URL(res.url());
      return (
        u.pathname === "/api/v1/jobs" &&
        u.searchParams.get("q") === batchTag &&
        Boolean(u.searchParams.get("posted_after")) &&
        !u.searchParams.get("cursor")
      );
    });
    await page
      .locator(".vagas-sidebar")
      .getByRole("button", { name: /Publicado em/ })
      .click();
    await page.locator("#desktop-posted").selectOption("7d");
    const periodPage1Res = await periodPage1Promise;
    expect(periodPage1Res.status()).toBe(200);
    const periodPage1Json = (await periodPage1Res.json()) as {
      hasMore: boolean;
      items: Array<{ id: string }>;
    };
    expect(periodPage1Json.hasMore).toBe(true);
    expect(periodPage1Json.items).toHaveLength(20);
    const page1PostedAfter = new URL(periodPage1Res.url()).searchParams.get(
      "posted_after"
    );
    expect(page1PostedAfter).toBeTruthy();

    await expect(page.getByTestId("job-card")).toHaveCount(20);
    const loadMoreBtn = page.getByRole("button", { name: "Carregar mais" });
    await expect(loadMoreBtn).toBeVisible();

    // Avança o relógio do navegador em +5000ms antes do append
    await page.evaluate(() => {
      const win = window as unknown as {
        __advanceClockMs?: (ms: number) => void;
      };
      win.__advanceClockMs?.(5000);
    });

    const page2Promise = page.waitForResponse((res) => {
      const u = new URL(res.url());
      return (
        u.pathname === "/api/v1/jobs" &&
        u.searchParams.get("q") === batchTag &&
        Boolean(u.searchParams.get("cursor"))
      );
    });
    await loadMoreBtn.click();
    const page2Res = await page2Promise;
    expect(page2Res.status()).toBe(200);

    const page2Url = new URL(page2Res.url());
    expect(page2Url.searchParams.get("posted_after")).toBe(page1PostedAfter);
    expect(page2Url.searchParams.get("cursor")).toBeTruthy();

    await expect(page.getByTestId("job-card")).toHaveCount(24);
    const renderedTitles = await page
      .getByTestId("job-card")
      .locator(".job-card-title-btn")
      .allTextContents();
    expect(new Set(renderedTitles).size).toBe(24);

    // Trocar período depois deve iniciar nova geração sem cursor e com novo posted_after
    await page.evaluate(() => {
      const win = window as unknown as {
        __advanceClockMs?: (ms: number) => void;
      };
      win.__advanceClockMs?.(5000);
    });
    const changedPeriodPromise = page.waitForResponse((res) => {
      const u = new URL(res.url());
      return (
        u.pathname === "/api/v1/jobs" &&
        u.searchParams.get("q") === batchTag &&
        u.searchParams.get("posted_after") !== page1PostedAfter
      );
    });
    await page.locator("#desktop-posted").selectOption("24h");
    const changedPeriodRes = await changedPeriodPromise;
    expect(changedPeriodRes.status()).toBe(200);

    const changedUrl = new URL(changedPeriodRes.url());
    expect(changedUrl.searchParams.get("cursor")).toBeNull();
    expect(changedUrl.searchParams.get("posted_after")).not.toBe(
      page1PostedAfter
    );

    expect(recordedRequests.some((r) => r.status === 409)).toBe(false);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    if (batchJobIds.length > 0) {
      await migratorClient.query(
        "DELETE FROM app.job_source_listings WHERE job_id = ANY($1::uuid[])",
        [batchJobIds]
      );
      await migratorClient.query(
        "DELETE FROM app.jobs WHERE id = ANY($1::uuid[])",
        [batchJobIds]
      );
    }
  }
});

test("desktop 1280x720 e 1440x900: feedback Buscando..., proteção contra resposta atrasada, estados vazios e erros 500/401", async ({
  page,
}) => {
  test.setTimeout(45_000);
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  let allowIntentionalHttpErrors = false;
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      if (
        allowIntentionalHttpErrors &&
        msg.text().includes("Failed to load resource")
      ) {
        return;
      }
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await page.setViewportSize({ width: 1280, height: 720 });

  const email = `e2e-fb-desk-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#PortalFeedback2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Dev Feedback Desktop");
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

  // Confirma aviso automático e ausência de termos internos de implementação
  await expect(page.locator(".vagas-sidebar")).toContainText(
    "Os resultados atualizam ao mudar os filtros"
  );
  await expect(page.locator("body")).not.toContainText("PR-07");

  const overflow1280 = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(overflow1280).toBe(false);

  // Intercepta /api/v1/jobs para controlar latência, ordem de resolução e erros sem tocar produção
  type DeferredRoute = {
    url: URL;
    fulfill: (options: {
      status: number;
      body: Record<string, unknown>;
    }) => Promise<void>;
  };
  const pendingRoutes: DeferredRoute[] = [];
  const nextPendingRoute = async (expectedCount: number) => {
    await expect
      .poll(() => pendingRoutes.length, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(expectedCount);
    return pendingRoutes[expectedCount - 1]!;
  };

  await page.route("**/api/v1/jobs?*", async (route) => {
    const url = new URL(route.request().url());
    await new Promise<void>((resolve) => {
      pendingRoutes.push({
        url,
        fulfill: async ({ status, body }) => {
          await route.fulfill({
            status,
            contentType: "application/json",
            body: JSON.stringify(body),
          });
          resolve();
        },
      });
    });
  });

  // 1) Dispara filtro lateral "Remoto" e segura resposta 1
  await page
    .locator(".vagas-sidebar")
    .getByLabel("Remoto", { exact: true })
    .check();

  const req1 = await nextPendingRoute(1);
  expect(req1.url.searchParams.getAll("work_mode")).toEqual(["remote"]);

  const resultsSection = page.getByLabel("Pesquisa e resultados de vagas");
  await expect(resultsSection).toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("jobs-search-submit")).toHaveText(
    "Buscando..."
  );
  await expect(page.getByTestId("results-searching")).toHaveText(/Buscando/);
  await expect(page.getByTestId("desktop-filter-searching")).toHaveText(
    /Buscando/
  );

  // 2) Enquanto resposta 1 ainda está pendente, dispara busca textual "Rust" (resposta 2)
  await page
    .getByLabel("Buscar por cargo, tecnologia ou empresa")
    .fill("Rust");
  await page.getByTestId("jobs-search-submit").click();

  const req2 = await nextPendingRoute(2);
  expect(req2.url.searchParams.get("q")).toBe("Rust");
  expect(req2.url.searchParams.getAll("work_mode")).toEqual(["remote"]);

  // 3) Resposta antiga (req1) chega atrasada: NÃO pode desligar Buscando... nem sobrescrever estado
  await req1.fulfill({
    status: 200,
    body: {
      items: [
        {
          id: "00000000-0000-4000-8000-000000000999",
          title: "Vaga Antiga Descartada",
          company: "Stale Co",
          stackTags: ["go"],
          contractType: "clt",
          workMode: "remote",
          seniority: "senior",
          location: "Remoto",
          country: "BR",
          eligibleCountries: ["BR"],
          salary: null,
          publishedAt: "2026-12-01T10:00:00.000Z",
          expiresAt: null,
          isActive: true,
          source: { id: "s1", key: "gupy", label: "Gupy" },
          externalHost: "example.invalid",
          attribution: [],
          myAction: null,
        },
      ],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-02T15:00:00.000Z",
      sourceFreshness: [
        {
          sourceId: "s1",
          key: "gupy",
          lastSuccessAt: "2026-12-02T14:50:00.000Z",
          expiresAt: null,
          state: "fresh",
          canRequestRefresh: false,
        },
      ],
    },
  });

  await expect(resultsSection).toHaveAttribute("aria-busy", "true");
  await expect(page.getByTestId("jobs-search-submit")).toHaveText(
    "Buscando..."
  );
  await expect(page.getByText("Vaga Antiga Descartada")).toHaveCount(0);

  // 4) Resposta mais recente (req2) conclui vazia com todas as fontes nunca sincronizadas
  await req2.fulfill({
    status: 200,
    body: {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-02T15:00:01.000Z",
      sourceFreshness: [
        {
          sourceId: "s1",
          key: "gupy",
          lastSuccessAt: null,
          expiresAt: null,
          state: "stale",
          canRequestRefresh: true,
        },
      ],
    },
  });

  await expect(resultsSection).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("jobs-search-submit")).toHaveText("Buscar");
  const statusEl = page.getByTestId("results-status");
  await expect(statusEl).toHaveAttribute("role", "status");
  await expect(statusEl).toHaveAttribute("aria-live", "polite");
  await expect(statusEl).toContainText("Busca concluída");
  const seqAfter2 = await statusEl.getAttribute("data-search-seq");
  expect(Number(seqAfter2)).toBeGreaterThanOrEqual(2);

  await expect(page.getByTestId("empty-state-panel")).toContainText(
    "As fontes ainda não tiveram uma sincronização. Aguarde a primeira atualização do catálogo."
  );

  // 5) Repetir a mesma busca ("Rust") via teclado (Enter) ainda gera GET, mostra Buscando... e atualiza confirmação mesmo retornando 0
  await page.getByTestId("jobs-search-submit").focus();
  await page.keyboard.press("Enter");
  const req3 = await nextPendingRoute(3);
  expect(req3.url.searchParams.get("q")).toBe("Rust");
  await expect(page.getByTestId("jobs-search-submit")).toHaveText(
    "Buscando..."
  );

  await req3.fulfill({
    status: 200,
    body: {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-02T15:00:05.000Z",
      sourceFreshness: [
        {
          sourceId: "s1",
          key: "gupy",
          lastSuccessAt: "2026-12-02T14:55:00.000Z",
          expiresAt: null,
          state: "fresh",
          canRequestRefresh: false,
        },
      ],
    },
  });

  await expect(page.getByTestId("jobs-search-submit")).toHaveText("Buscar");
  const seqAfter3 = await statusEl.getAttribute("data-search-seq");
  expect(Number(seqAfter3)).toBe(Number(seqAfter2) + 1);
  await expect(page.getByTestId("empty-state-panel")).toContainText(
    "Nenhuma vaga encontrada para esses filtros"
  );

  // 6) Erro 500 encerra Buscando... e exibe alerta sem mostrar estado vazio como sucesso
  allowIntentionalHttpErrors = true;
  await page.getByTestId("jobs-search-submit").click();
  const req4 = await nextPendingRoute(4);
  await expect(page.getByTestId("jobs-search-submit")).toHaveText(
    "Buscando..."
  );

  await req4.fulfill({
    status: 500,
    body: {
      error: {
        code: "internal_error",
        message: "Falha simulada no catálogo.",
      },
    },
  });

  await expect(resultsSection).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("jobs-search-submit")).toHaveText("Buscar");
  await expect(page.getByRole("alert").first()).toContainText(
    "Serviço temporariamente indisponível."
  );
  await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);

  // 7) Tentar novamente com erro 401 oferece "Entrar novamente" e encerra indicador
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  const req5 = await nextPendingRoute(5);
  await expect(page.getByTestId("jobs-search-submit")).toHaveText(
    "Buscando..."
  );
  await req5.fulfill({
    status: 401,
    body: {
      error: {
        code: "unauthorized",
        message: "Sessão expirada simulada.",
      },
    },
  });

  await expect(resultsSection).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert").first()).toContainText(
    "Sessão expirada simulada."
  );
  await expect(
    page.getByRole("link", { name: "Entrar novamente" })
  ).toHaveAttribute("href", "/entrar?next=/vagas");
  await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);

  // Os demais erros HTTP também encerram a busca sem anunciar sucesso vazio.
  for (const status of [400, 403, 503]) {
    const expectedCount = pendingRoutes.length + 1;
    await page.getByTestId("jobs-search-submit").click();
    const request = await nextPendingRoute(expectedCount);
    await request.fulfill({
      status,
      body: { error: { code: "simulated_error", message: `Falha simulada ${status}.` } },
    });
    await expect(resultsSection).toHaveAttribute("aria-busy", "false");
    await expect(page.getByRole("alert").first()).toContainText(
      status >= 500 ? "Serviço temporariamente indisponível." : `Falha simulada ${status}.`
    );
    await expect(statusEl).toBeEmpty();
    await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);
  }

  // 8) Limpar filtros pela sidebar em 1440x900 restaura catálogo sem overflow horizontal
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".vagas-sidebar").getByRole("button", { name: "Limpar filtros" }).click();
  const req6 = await nextPendingRoute(9);
  expect(req6.url.searchParams.get("q")).toBeNull();
  expect(req6.url.searchParams.getAll("work_mode")).toEqual([]);
  await req6.fulfill({
    status: 200,
    body: {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: "2026-12-02T15:00:10.000Z",
      sourceFreshness: [],
    },
  });

  const overflow1440 = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(overflow1440).toBe(false);

  // Ordenação usa a mesma busca; uma falha de rede oferece recuperação.
  const sortRequestCount = pendingRoutes.length + 1;
  await page.getByLabel("Ordenar:").selectOption("salary_desc");
  const sortRequest = await nextPendingRoute(sortRequestCount);
  expect(sortRequest.url.searchParams.get("sort")).toBe("salary_desc");
  await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);
  await sortRequest.fulfill({ status: 200, body: {
    items: [], nextCursor: null, hasMore: false,
    asOf: "2026-12-02T15:00:11.000Z", sourceFreshness: [],
  } });
  await expect(statusEl).toContainText("Busca concluída");
  await page.unroute("**/api/v1/jobs?*");
  await page.route("**/api/v1/jobs?*", (route) => route.abort("failed"));
  await page.getByTestId("jobs-search-submit").click();
  await expect(resultsSection).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert").first()).toContainText("Falha de conexão");
  await expect(page.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);

  // A resposta retida até o timeout termina o indicador pelo mesmo caminho.
  await page.unroute("**/api/v1/jobs?*");
  await page.route("**/api/v1/jobs?*", () => {});
  const timeoutRequest = page.waitForRequest("**/api/v1/jobs?*");
  await page.getByRole("button", { name: "Tentar novamente" }).click();
  await timeoutRequest;
  await expect(resultsSection).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("alert").first()).toContainText(
    "A consulta demorou mais que o esperado. Tente novamente.", { timeout: 15_000 }
  );
  await expect(resultsSection).toHaveAttribute("aria-busy", "false");
  await expect(statusEl).toBeEmpty();
  await expect(page.getByTestId("empty-state-panel")).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("mobile 390x844 e 360x640: drawer exibe status da busca, Ver resultados fecha drawer e Limpar funciona em drawer e chips", async ({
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

  await page.setViewportSize({ width: 390, height: 844 });

  const email = `e2e-fb-mob-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#PortalMobile2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Dev Feedback Mobile");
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

  type DeferredRoute = {
    url: URL;
    fulfill: (body: Record<string, unknown>) => Promise<void>;
  };
  const pendingRoutes: DeferredRoute[] = [];
  const nextPendingRoute = async (expectedCount: number) => {
    await expect
      .poll(() => pendingRoutes.length, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(expectedCount);
    return pendingRoutes[expectedCount - 1]!;
  };

  await page.route("**/api/v1/jobs?*", async (route) => {
    const url = new URL(route.request().url());
    await new Promise<void>((resolve) => {
      pendingRoutes.push({
        url,
        fulfill: async (body) => {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify(body),
          });
          resolve();
        },
      });
    });
  });

  // Abre drawer mobile, altera filtro e confirma feedback Buscando... dentro do próprio drawer
  await page.getByRole("button", { name: /Filtros \(0\)/ }).click();
  const drawer = page.locator("dialog.portal-dialog--drawer[open]");
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText("Os resultados atualizam ao mudar os filtros");

  await drawer.getByLabel("Remoto", { exact: true }).check();
  const req1 = await nextPendingRoute(1);
  expect(req1.url.searchParams.getAll("work_mode")).toEqual(["remote"]);
  await expect(drawer.getByTestId("mobile-filter-searching")).toContainText(
    "Buscando..."
  );
  await expect(drawer.getByTestId("mobile-filter-searching")).toBeInViewport();

  // Clicar Ver resultados enquanto ainda busca fecha o drawer e mostra a busca atual na coluna
  await drawer.getByRole("button", { name: "Ver resultados" }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByTestId("mobile-bar-searching")).toHaveText(
    "Buscando..."
  );
  await expect(page.getByTestId("results-searching")).toContainText(
    "Buscando..."
  );

  await req1.fulfill({
    items: [],
    nextCursor: null,
    hasMore: false,
    asOf: "2026-12-02T15:01:00.000Z",
    sourceFreshness: [
      {
        sourceId: "s1",
        key: "gupy",
        lastSuccessAt: "2026-12-02T14:55:00.000Z",
        expiresAt: null,
        state: "fresh",
        canRequestRefresh: false,
      },
    ],
  });

  await expect(page.getByTestId("results-status")).toContainText(
    "Busca concluída"
  );

  // Reabrir drawer e limpar pelo botão Limpar filtros do drawer
  await page.getByRole("button", { name: /Filtros \(1\)/ }).click();
  await expect(drawer).toBeVisible();
  await drawer
    .locator(".dialog-footer")
    .getByRole("button", { name: "Limpar filtros" })
    .click();
  const req2 = await nextPendingRoute(2);
  expect(req2.url.searchParams.getAll("work_mode")).toEqual([]);
  await req2.fulfill({
    items: [],
    nextCursor: null,
    hasMore: false,
    asOf: "2026-12-02T15:01:05.000Z",
    sourceFreshness: [],
  });
  await expect(drawer.getByTestId("mobile-filter-status")).toContainText(
    "Busca concluída"
  );

  // Ativa "Híbrido", fecha drawer e limpa pela barra de chips em 360x640
  await drawer.getByLabel("Híbrido", { exact: true }).check();
  const req3 = await nextPendingRoute(3);
  expect(req3.url.searchParams.getAll("work_mode")).toEqual(["hybrid"]);
  await req3.fulfill({
    items: [],
    nextCursor: null,
    hasMore: false,
    asOf: "2026-12-02T15:01:10.000Z",
    sourceFreshness: [],
  });
  await drawer.getByRole("button", { name: "Ver resultados" }).click();
  await expect(drawer).toBeHidden();

  await page.setViewportSize({ width: 360, height: 640 });
  const overflow360 = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth
  );
  expect(overflow360).toBe(false);

  await page
    .locator(".active-chips-bar")
    .getByRole("button", { name: "Limpar filtros" })
    .click();
  const req4 = await nextPendingRoute(4);
  expect(req4.url.searchParams.getAll("work_mode")).toEqual([]);
  await req4.fulfill({
    items: [],
    nextCursor: null,
    hasMore: false,
    asOf: "2026-12-02T15:01:15.000Z",
    sourceFreshness: [],
  });
  await expect(page.locator(".active-chips-bar")).toHaveCount(0);

  // Repete a interação no drawer menor e remove um chip individual pelo teclado.
  await page.getByRole("button", { name: /Filtros \(0\)/ }).click();
  await drawer.getByLabel("Remoto", { exact: true }).check();
  const req5 = await nextPendingRoute(5);
  expect(req5.url.searchParams.getAll("work_mode")).toEqual(["remote"]);
  await expect(drawer.getByTestId("mobile-filter-searching")).toBeVisible();
  await expect(drawer.getByTestId("mobile-filter-searching")).toBeInViewport();
  await req5.fulfill({ items: [], nextCursor: null, hasMore: false,
    asOf: "2026-12-02T15:01:20.000Z", sourceFreshness: [] });
  await expect(drawer.getByTestId("mobile-filter-status")).toHaveAttribute("role", "status");
  await expect(drawer.getByTestId("mobile-filter-status")).toBeVisible();
  await drawer.getByRole("button", { name: "Ver resultados" }).click();
  await page.getByRole("button", { name: "Remover filtro Remoto" }).focus();
  await page.keyboard.press("Enter");
  const req6 = await nextPendingRoute(6);
  expect(req6.url.searchParams.getAll("work_mode")).toEqual([]);
  await req6.fulfill({ items: [], nextCursor: null, hasMore: false,
    asOf: "2026-12-02T15:01:25.000Z", sourceFreshness: [] });
  await expect(page.locator(".active-chips-bar")).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

