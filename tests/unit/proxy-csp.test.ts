import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { buildCspHeader } from "@/lib/security/csp";
import { proxy } from "../../proxy";

describe("proxy CSP nonce and security headers", () => {
  it("gera CSP estrita sem unsafe-eval em produção", () => {
    const prodCsp = buildCspHeader({
      nonce: "abc123nonce==",
      isDevelopment: false,
      upgradeInsecureRequests: true,
    });

    expect(prodCsp).toContain("script-src 'self' 'nonce-abc123nonce==' 'strict-dynamic'");
    expect(prodCsp).not.toContain("unsafe-eval");
    expect(prodCsp).toContain("style-src 'self' 'nonce-abc123nonce=='");
    expect(prodCsp).toContain("object-src 'none'");
    expect(prodCsp).toContain("base-uri 'self'");
    expect(prodCsp).toContain("frame-ancestors 'none'");
    expect(prodCsp).toContain("form-action 'self'");
    expect(prodCsp).toContain("upgrade-insecure-requests");
  });

  it("sobrescreve header x-nonce forjado pelo cliente e gera nonce único por request", () => {
    const req1 = new NextRequest("http://localhost:3000/entrar", {
      headers: {
        "x-nonce": "spoofed-client-nonce",
        "content-security-policy": "default-src *",
      },
    });
    const req2 = new NextRequest("http://localhost:3000/cadastro");

    const res1 = proxy(req1);
    const res2 = proxy(req2);

    const csp1 = res1.headers.get("content-security-policy");
    const csp2 = res2.headers.get("content-security-policy");

    expect(csp1).toBeTruthy();
    expect(csp2).toBeTruthy();
    expect(csp1).not.toContain("spoofed-client-nonce");
    expect(csp1).not.toBe(csp2);

    // Header interno encaminhado ao Next também foi sobrescrito
    const forwardedNonce = res1.headers.get("x-middleware-request-x-nonce");
    if (forwardedNonce !== null) {
      expect(forwardedNonce).not.toBe("spoofed-client-nonce");
      expect(csp1).toContain(`'nonce-${forwardedNonce}'`);
    }

    expect(res1.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res1.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(res1.headers.get("x-frame-options")).toBe("DENY");
  });
});
