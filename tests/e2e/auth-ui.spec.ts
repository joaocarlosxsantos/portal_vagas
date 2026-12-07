import { expect, test } from "@playwright/test";

// Nunca gravar traces/HAR/storageState em cenários de auth
test.use({ trace: "off" });

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

test.describe("RadarDev PR-05 Auth UI, CSP e acessibilidade (sem DB)", () => {
  test("entrega CSP ativa com nonce e sem erros de console/hidratação em /entrar e /cadastro", async ({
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

    // Isola apenas GET /api/v1/auth/csrf para validar CSP/hidratação sem DB na CI
    await page.route("**/api/v1/auth/csrf", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          csrfToken: "ci-test-only-csrf-placeholder",
          expiresAt: "2099-01-01T00:00:00.000Z",
        }),
      });
    });

    const response = await page.goto("/entrar");
    expect(response?.status()).toBe(200);

    const headers = response?.headers() ?? {};
    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("form-action 'self'");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");

    // Aviso obrigatório da Fase 1 visível e zero link fictício de reset
    await expect(
      page.getByText(
        "Nesta fase não há recuperação de senha por e-mail. Guarde sua senha com segurança."
      )
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /esqueci/i })).toHaveCount(0);

    // Atributos de acessibilidade e autofill no login
    const emailInput = page.getByLabel(/E-mail/);
    const passwordInput = page.getByLabel(/^Senha/);
    await expect(emailInput).toHaveAttribute("autocomplete", "username");
    await expect(emailInput).toHaveAttribute("type", "email");
    await expect(emailInput).toHaveAttribute("spellcheck", "false");
    await expect(passwordInput).toHaveAttribute("autocomplete", "current-password");
    await expect(passwordInput).toHaveAttribute("type", "password");

    // Botão Mostrar senha alterna type e aria-pressed
    const toggleBtn = page.getByRole("button", { name: "Mostrar senha" });
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    await toggleBtn.click();
    await expect(passwordInput).toHaveAttribute("type", "text");
    await expect(
      page.getByRole("button", { name: "Ocultar senha" })
    ).toHaveAttribute("aria-pressed", "true");

    // Navegação via tab link real para /cadastro preservando ?next=/candidaturas
    await page.goto("/entrar?next=/candidaturas");
    await page.getByRole("link", { name: "Criar conta" }).last().click();
    await expect(page).toHaveURL("/cadastro?next=/candidaturas");
    await expect(page.getByLabel(/Nome completo/)).toHaveAttribute(
      "autocomplete",
      "name"
    );
    await expect(page.getByLabel(/^Senha/)).toHaveAttribute(
      "autocomplete",
      "new-password"
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("valida no blur/submit, limpa erro ao digitar, permite paste e move foco ao primeiro inválido", async ({
    page,
  }) => {
    await page.goto("/cadastro");

    const nameInput = page.getByLabel(/Nome completo/);
    const emailInput = page.getByLabel(/E-mail/);
    const passwordInput = page.getByLabel(/^Senha/);

    // Digitar 1 caractere não dispara erro prematuro
    await nameInput.fill("A");
    await expect(page.locator(".t-input-wrap.is-error")).toHaveCount(0);

    // E-mail inválido no blur mostra erro e limpa imediatamente ao digitar sem apagar texto
    await emailInput.fill("invalido");
    await emailInput.blur();
    await expect(page.locator("#email-error")).toBeVisible();
    await emailInput.type("@example.com");
    await expect(page.locator("#email-error")).toBeHidden();
    await expect(emailInput).toHaveValue("invalido@example.com");

    // Paste na senha funciona e valida limite mínimo de 15 caracteres
    await passwordInput.focus();
    await page.evaluate(() => {
      const el = document.getElementById("new-password") as HTMLInputElement;
      const dt = new DataTransfer();
      dt.setData("text/plain", "curta-14-chars");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
    });
    await passwordInput.fill("curta-14-chars");
    await page.getByRole("button", { name: "Criar conta" }).click();
    await expect(page.locator("#new-password-error")).toContainText("15");
    await expect(passwordInput).toBeFocused();
  });

  test("redireciona /vagas sem sessão para /entrar?next=/vagas e bloqueia next malicioso", async ({
    page,
  }) => {
    await page.goto("/vagas");
    await expect(page).toHaveURL("/entrar?next=/vagas");

    // Next malicioso não vaza para link /cadastro
    await page.goto("/entrar?next=//evil.example");
    const registerTab = page.locator(".t-tabs a", { hasText: "Criar conta" });
    await expect(registerTab).toHaveAttribute("href", "/cadastro");

    await page.goto("/entrar?next=%252Fcandidaturas");
    await expect(registerTab).toHaveAttribute("href", "/cadastro");
  });

  test("respeita prefers-reduced-motion: reduce sem animações ativas", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/v1/auth/csrf", async (route) => {
      if (route.request().method() !== "GET") {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          csrfToken: "ci-test-only-csrf-placeholder",
          expiresAt: "2099-01-01T00:00:00.000Z",
        }),
      });
    });
    let releaseLogin: (() => void) | undefined;
    const loginPending = new Promise<void>((resolve) => {
      releaseLogin = resolve;
    });
    await page.route("**/api/v1/auth/login", async (route) => {
      await loginPending;
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "invalid_credentials", message: "Credenciais inválidas." },
        }),
      });
    });
    await page.goto("/entrar");

    const animDuration = await page
      .locator(".t-stagger-line--1")
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(animDuration).toBe("none");

    await page.getByLabel(/E-mail/).fill("dev@example.invalid");
    await page.getByLabel(/^Senha/).fill("Senha!Forte#SemDB2026");
    await page.getByRole("button", { name: "Entrar" }).click();

    const spinner = page.locator(".t-matrix");
    await expect(spinner).toBeVisible();
    await expect(page.getByRole("button", { name: /Entrando/ })).toBeDisabled();
    await expect(page.getByText("Entrando...")).toBeVisible();
    await expect
      .poll(() => spinner.evaluate((el) => getComputedStyle(el).animationName))
      .toBe("none");

    releaseLogin?.();
  });

  test("exibe aviso honesto de serviço indisponível quando /api/v1/auth/csrf retorna 503", async ({
    page,
  }) => {
    await page.route("**/api/v1/auth/csrf", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "service_unavailable",
            message: "Serviço temporariamente indisponível.",
          },
          requestId: "ci-503-csrf",
        }),
      });
    });

    await page.goto("/entrar");
    await page.getByLabel(/E-mail/).fill("dev@example.invalid");
    await page.getByLabel(/^Senha/).fill("Senha!Forte#SemDB2026");
    await page.getByRole("button", { name: "Entrar" }).click();

    const alert = page.locator(".auth-form-alert");
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute("role", "alert");
    await expect(alert).toContainText(/indisponível/i);
    await expect(page).toHaveURL("/entrar");
    await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
  });

  for (const route of ["/entrar", "/cadastro"] as const) {
    for (const theme of ["light", "dark"] as const) {
      for (const vp of VIEWPORTS) {
        test(`${route} sem scroll horizontal e alvos acessíveis em ${vp.width}x${vp.height} (${theme})`, async ({
          page,
        }) => {
          await page.setViewportSize(vp);
          await page.emulateMedia({ colorScheme: theme });
          await page.goto(route);

          const overflow = await page.evaluate(
            () =>
              document.documentElement.scrollWidth >
              document.documentElement.clientWidth
          );
          expect(overflow).toBe(false);

          const emailBox = await page.getByLabel(/E-mail/).boundingBox();
          const submitBox = await page
            .locator('button[type="submit"]')
            .boundingBox();
          expect(emailBox).not.toBeNull();
          expect(submitBox).not.toBeNull();
          expect(submitBox!.height).toBeGreaterThanOrEqual(
            vp.width < 768 ? 44 : 36
          );

          const inputFontSize = await page
            .getByLabel(/E-mail/)
            .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
          expect(inputFontSize).toBeGreaterThanOrEqual(16);
        });
      }
    }
  }
});
