import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

import { HeaderNavLink, MobileNav } from "@/components/mobile-nav";

describe("MobileNav", () => {
  it("renderiza botão hambúrguer fechado por padrão com atributos de acessibilidade e children", () => {
    const html = renderToStaticMarkup(
      createElement(
        MobileNav,
        null,
        createElement("a", { href: "/entrar", className: "nav-link" }, "Entrar"),
        createElement("a", { href: "/cadastro", className: "nav-link" }, "Criar conta")
      )
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Abrir menu"');
    expect(html).toContain('aria-label="Navegação principal"');
    expect(html).toContain('data-open="false"');
    expect(html).toContain("Entrar");
    expect(html).toContain("Criar conta");

    const controlsMatch = html.match(/aria-controls="([^"]+)"/);
    const navIdMatch = html.match(/<nav[^>]*id="([^"]+)"/);
    expect(controlsMatch?.[1]).toBeTruthy();
    expect(navIdMatch?.[1]).toBe(controlsMatch?.[1]);
  });

  it("HeaderNavLink marca aria-current='page' e classe is-active apenas na rota ativa", () => {
    const activeHtml = renderToStaticMarkup(
      createElement(
        HeaderNavLink,
        { href: "/", className: "nav-link nav-link--secondary" },
        "Início"
      )
    );
    expect(activeHtml).toContain('aria-current="page"');
    expect(activeHtml).toContain("is-active");

    const inactiveHtml = renderToStaticMarkup(
      createElement(
        HeaderNavLink,
        { href: "/vagas", className: "nav-link nav-link--secondary" },
        "Vagas"
      )
    );
    expect(inactiveHtml).not.toContain('aria-current="page"');
    expect(inactiveHtml).not.toContain("is-active");
  });
});
