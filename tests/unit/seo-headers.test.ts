import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config.ts";
import robots from "../../app/robots";
import sitemap from "../../app/sitemap";
import { getAppEnv } from "@/lib/env";

describe("headers de segurança da API", () => {
  it("aplica nosniff, referrer, frame e permissions a /api, sem CSP", async () => {
    const rules = await nextConfig.headers?.();
    const apiRule = rules?.find((rule) => rule.source === "/api/:path*");
    const headers = Object.fromEntries(
      (apiRule?.headers ?? []).map((h) => [h.key, h.value])
    );

    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Permissions-Policy"]).toBeDefined();
    expect(headers["Content-Security-Policy"]).toBeUndefined();
  });
});

describe("robots e sitemap", () => {
  const origin = getAppEnv().APP_ORIGIN;

  it("permite a home e bloqueia /api/ e rotas privadas", () => {
    const rules = robots().rules;
    expect(rules).toMatchObject({ userAgent: "*", allow: "/" });
    const disallow = (rules as { disallow: string[] }).disallow;
    expect(disallow).toEqual(expect.arrayContaining(["/api/", "/vagas", "/candidaturas"]));
    expect(robots().sitemap).toBe(new URL("/sitemap.xml", origin).toString());
  });

  it("lista a home como URL absoluta no sitemap", () => {
    expect(sitemap()).toEqual([{ url: new URL("/", origin).toString() }]);
  });
});
