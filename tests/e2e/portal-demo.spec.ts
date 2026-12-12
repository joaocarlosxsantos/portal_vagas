import { expect, test } from "@playwright/test";

// Sem trace/HAR/storageState
test.use({ trace: "off", screenshot: "off", video: "off" });

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

test.describe("RadarDev PR-06b Landing Demo & rotas protegidas (sem DB)", () => {
  test("Landing / funciona sem DB com CSP ativa, 6 fixtures na demo, filtros, sessionStorage e redirecionamento de /candidaturas", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const privateCalls: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });
    page.on("request", (req) => {
      if (req.url().includes("/api/v1/me/")) {
        privateCalls.push(req.url());
      }
    });

    const response = await page.goto("/");
    expect(response?.status()).toBe(200);

    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).not.toContain("'unsafe-eval'");

    await expect(
      page.getByTestId("demo-jobs-widget").getByText("Exemplo", { exact: true })
    ).toBeVisible();
    await expect(page.getByTestId("demo-job-card")).toHaveCount(3);
    await expect(page.getByTestId("demo-show-more")).toBeVisible();

    await page.getByTestId("cta-try-demo").click();
    await expect(page.locator("#demo-search-input")).toBeFocused();

    await page.getByTestId("demo-show-more").click();
    await expect(page.getByTestId("demo-job-card")).toHaveCount(6);

    // Zero link externo real na demo
    const demoExternalLinks = await page
      .getByTestId("demo-jobs-widget")
      .locator('a[href^="http"]')
      .count();
    expect(demoExternalLinks).toBe(0);

    // Filtro por busca .NET -> GET /api/v1/demo/jobs
    const demoApiPromise = page.waitForResponse(
      (res) => res.url().includes("/api/v1/demo/jobs") && res.status() === 200
    );
    await page.getByLabel("Filtrar vagas da demonstração").fill(".NET");
    await demoApiPromise;
    await expect(page.getByTestId("demo-job-card")).toHaveCount(1);
    await expect(page.getByTestId("demo-job-card").first()).toContainText(
      ".NET / C#"
    );

    // Limpar busca e testar chip PJ + salvar/simular candidatura
    await page.getByLabel("Limpar busca da demonstração").click();
    await expect(page.getByTestId("demo-job-card")).toHaveCount(6);

    await page.getByRole("button", { name: "PJ", exact: true }).click();
    await expect(page.getByTestId("demo-job-card")).toHaveCount(1);

    const saveBtn = page
      .getByTestId("demo-job-card")
      .first()
      .getByRole("button", { name: "Salvar" });
    await saveBtn.click();
    await expect(
      page
        .getByTestId("demo-job-card")
        .first()
        .getByRole("button", { name: "Salva" })
    ).toHaveAttribute("aria-pressed", "true");

    await page
      .getByTestId("demo-job-card")
      .first()
      .getByRole("button", { name: "Candidatar-se" })
      .click();
    await expect(
      page.getByText(/Modo demonstração: você marcou/i)
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Criar conta para salvar de verdade" })
    ).toHaveAttribute("href", "/cadastro");

    // Reload preserva Salva via sessionStorage
    await page.reload();
    await expect(
      page
        .getByTestId("demo-job-card")
        .first()
        .getByRole("button", { name: "Salva" })
    ).toHaveAttribute("aria-pressed", "true");

    // Isola apenas GET /api/v1/auth/csrf ao validar o redirecionamento /candidaturas -> /entrar sem DB na CI
    await page.route("**/api/v1/auth/csrf", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          csrfToken: "ci-test-only-csrf-placeholder",
          expiresAt: "2099-01-01T00:00:00.000Z",
        }),
      });
    });

    // /candidaturas sem sessão -> /entrar?next=/candidaturas
    await page.goto("/candidaturas");
    await expect(page).toHaveURL("/entrar?next=/candidaturas");

    expect(privateCalls).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    for (const vp of VIEWPORTS) {
      test(`Landing + Demo sem overflow horizontal em ${vp.width}x${vp.height} (${theme})`, async ({
        page,
      }) => {
        await page.setViewportSize(vp);
        await page.emulateMedia({ colorScheme: theme });
        await page.goto("/");

        const hasHorizontalOverflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth
        );
        expect(hasHorizontalOverflow).toBe(false);

        const firstApplyBtn = page
          .getByTestId("demo-job-card")
          .first()
          .getByRole("button", { name: "Candidatar-se" });
        const box = await firstApplyBtn.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(
          vp.width < 768 ? 44 : 36
        );
      });
    }
  }
});
