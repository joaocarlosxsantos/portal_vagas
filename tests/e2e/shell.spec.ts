import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
] as const;

test.describe("RadarDev PR-01 health & shell", () => {
  test("GET /api/v1/health retorna 200 sem cache e POST retorna 405", async ({
    request,
  }) => {
    const getRes = await request.get("/api/v1/health");
    expect(getRes.status()).toBe(200);
    expect(getRes.headers()["cache-control"]).toBe("no-store");
    expect(await getRes.json()).toEqual({
      status: "ok",
      service: "radardev",
    });

    const postRes = await request.post("/api/v1/health");
    expect(postRes.status()).toBe(405);
    expect(postRes.headers()["cache-control"]).toBe("no-store");
  });

  test("alterna Light/Dark via teclado, persiste cookie ao recarregar e não gera erros de console", async ({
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

    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");

    await expect(page).toHaveTitle(/RadarDev/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /Vagas dev de vários portais, em um só lugar/,
      })
    ).toBeVisible();

    const toggle = page.getByTestId("theme-toggle");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute(
      "aria-label",
      "Alternar tema claro/escuro"
    );
    await expect(toggle).toContainText("Tema escuro");

    await toggle.focus();
    await page.keyboard.press("Enter");

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggle).toContainText("Tema claro");

    const darkBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor
    );
    expect(darkBg).toBe("rgb(10, 10, 10)");

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(toggle).toContainText("Tema claro");

    await toggle.click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
    await expect(toggle).toContainText("Tema escuro");

    const lightBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor
    );
    expect(lightBg).toBe("rgb(250, 250, 250)");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    for (const vp of VIEWPORTS) {
      test(`sem scroll horizontal em ${vp.width}x${vp.height} no tema ${theme}`, async ({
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

        const toggle = page.getByTestId("theme-toggle");
        if (vp.width < 768) {
          await expect(toggle).toBeHidden();
          await page.getByTestId("mobile-nav-toggle").click();
          await expect(toggle).toBeVisible();
        } else {
          await expect(toggle).toBeVisible();
          if (vp.width === 1280) {
            const headerBox = await page.locator("header.site-header").boundingBox();
            expect(headerBox).not.toBeNull();
            expect(headerBox!.height).toBeLessThanOrEqual(68);
          }
        }

        const toggleBox = await toggle.boundingBox();
        expect(toggleBox).not.toBeNull();
        expect(toggleBox!.height).toBeGreaterThanOrEqual(44);

        if (vp.width < 768) {
          await toggle.click();
          await expect(page.locator("nav.header-nav")).toHaveAttribute(
            "data-open",
            "true"
          );
          await expect(toggle).toBeVisible();
        }
      });
    }
  }
});
