import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

// Sem trace/HAR/storageState para não registrar cookies, CSRF ou senhas
test.use({ trace: "off", screenshot: "off", video: "off" });

let migratorClient: Client;
const createdEmails: string[] = [];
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
});

test.afterAll(async () => {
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
  const gupySourceId = "22222222-2222-4222-8222-222222222201";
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
