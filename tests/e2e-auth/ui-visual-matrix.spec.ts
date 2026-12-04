import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { Client } from "pg";
import { assertSafeTestTarget } from "@/db/guard";

test.use({ trace: "off", screenshot: "off", video: "off" });
test.setTimeout(300_000);

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1366, height: 768 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

const ROUTES = [
  { path: "/", file: "home" },
  { path: "/entrar", file: "entrar" },
  { path: "/cadastro", file: "cadastro" },
  { path: "/vagas", file: "vagas" },
  { path: "/candidaturas", file: "candidaturas" },
] as const;

const reportDirectory =
  process.env.UI_MOBILE_SCREENSHOT_DIR ??
  "C:\\Obsidian\\mutano\\Projetos\\portal-vagas\\relatorios\\ui-mobile";

let databaseClient: Client;
const createdEmails: string[] = [];

test.beforeAll(async () => {
  const target = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");
  databaseClient = new Client({
    connectionString: target.url,
    connectionTimeoutMillis: 5000,
  });
  await databaseClient.connect();
  await databaseClient.query("SET ROLE radardev_owner");
  await mkdir(reportDirectory, { recursive: true });
});

test.afterAll(async () => {
  if (createdEmails.length > 0) {
    await databaseClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [createdEmails]
    );
  }
  if (databaseClient) {
    await databaseClient.query(
      "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot'"
    );
    await databaseClient.end();
  }
});

test("captura matriz visual RadarDev autenticada: 5 rotas, 6 viewports, light e dark", async ({
  page,
}) => {
  const auditRows: Array<{
    route: string;
    theme: string;
    viewport: (typeof VIEWPORTS)[number];
    screenshot: string;
    interactiveCount: number;
    undersizedTargets: Array<{ label: string; width: number; height: number }>;
  }> = [];
  const email = `e2e-visual-${randomUUID()}@radardev.test`;
  createdEmails.push(email);
  const password = "Senha!Forte#VisualMatrix2026";

  await page.goto("/cadastro");
  await page.getByLabel(/Nome completo/).fill("Usuário Visual Sintético");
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

  for (const theme of ["light", "dark"] as const) {
    await page.context().addCookies([
      {
        name: "radardev_theme",
        value: theme,
        url: "http://127.0.0.1:3101",
        sameSite: "Lax",
      },
    ]);

    for (const route of ROUTES) {
      await page.goto(route.path, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      if (route.path === "/vagas") {
        await expect(page).toHaveURL(/\/vagas(?:\?|$)/);
        await page.locator(".job-card, .empty-state-panel").first().waitFor();
      } else if (route.path === "/candidaturas") {
        await expect(page).toHaveURL(/\/candidaturas(?:\?|$)/);
        await page
          .locator('[data-testid="application-card"], .empty-state-panel')
          .first()
          .waitFor();
      }

      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport);
        const targets = await page
          .locator(
            'button:visible, input:visible:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select:visible, textarea:visible, .portal-btn:visible, .nav-link:visible, .brand:visible, .footer-link:visible, .job-attribution-link:visible, .job-card-title-btn:visible, label.filter-check-label:visible'
          )
          .evaluateAll((elements) =>
            elements.map((element) => {
              const rect = element.getBoundingClientRect();
              return {
                label:
                  element.getAttribute("aria-label") ||
                  element.textContent?.trim().replace(/\s+/g, " ").slice(0, 80) ||
                  element.tagName.toLowerCase(),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              };
            })
          );
        const undersizedTargets = targets.filter(
          (target) => target.width < 44 || target.height < 44
        );
        expect(undersizedTargets).toEqual([]);

        const filename = `after-${route.file}-${viewport.width}x${viewport.height}-${theme}.png`;
        await page.screenshot({
          path: path.join(reportDirectory, filename),
          fullPage: true,
          animations: "disabled",
        });
        auditRows.push({
          route: route.path,
          theme,
          viewport,
          screenshot: filename,
          interactiveCount: targets.length,
          undersizedTargets,
        });
      }
    }
  }

  await writeFile(
    path.join(reportDirectory, "after-audit.json"),
    JSON.stringify(
      {
        routes: ROUTES.map((route) => route.path),
        viewports: VIEWPORTS,
        themes: ["light", "dark"],
        authenticated: true,
        trace: "off",
        captures: auditRows,
      },
      null,
      2
    ),
    "utf8"
  );
});
