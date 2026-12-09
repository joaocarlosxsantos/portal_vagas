import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

import { MobileNav } from "@/components/mobile-nav";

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
});
