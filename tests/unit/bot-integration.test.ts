import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  BotIntegrationClient,
  DEFAULT_TOKEN_EXPIRATION_DAYS,
  TOKEN_EXPIRATION_OPTIONS,
  buildMcpConfigJson,
  buildMcpServerUrl,
} from "@/components/integration/bot-integration-client";
import { I18nProvider } from "@/i18n/client";
import { getDictionary } from "@/i18n/translator";
import { createAuthApiClient } from "@/lib/client/auth-api";

describe("bot integration page logic & client", () => {
  it("expõe as opções esperadas de validade com 90 dias como padrão", () => {
    expect(TOKEN_EXPIRATION_OPTIONS).toEqual([30, 90, 180, 365]);
    expect(DEFAULT_TOKEN_EXPIRATION_DAYS).toBe(90);
  });

  it("deriva a URL do MCP a partir da origem informada", () => {
    expect(buildMcpServerUrl("https://radardev.example")).toBe(
      "https://radardev.example/api/mcp"
    );
    expect(buildMcpServerUrl("http://localhost:3000/")).toBe(
      "http://localhost:3000/api/mcp"
    );
    expect(buildMcpServerUrl("  ")).toBe("/api/mcp");
  });

  it("gera JSON de configuração MCP válido com streamable-http e placeholder de token", () => {
    const raw = buildMcpConfigJson("https://app.example/api/mcp");
    const parsed = JSON.parse(raw) as {
      mcpServers: {
        radardev: {
          transport: string;
          url: string;
          headers: { Authorization: string };
        };
      };
    };

    expect(parsed.mcpServers.radardev).toEqual({
      transport: "streamable-http",
      url: "https://app.example/api/mcp",
      headers: {
        Authorization: "Bearer ${RADARDEV_BOT_TOKEN}",
      },
    });
  });

  it("renderiza seletor de validade, aviso de exibição única e URL do MCP em PT-BR e EN", () => {
    const htmlPt = renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale: "pt-BR", messages: getDictionary("pt-BR") },
        createElement(BotIntegrationClient, {
          userName: "Ada Lovelace",
          userEmail: "ada@example.com",
          fallbackOrigin: "https://portal.example",
        })
      )
    );

    expect(htmlPt).toContain("Integração");
    expect(htmlPt).toContain("Gerar token");
    expect(htmlPt).toContain("30 dias");
    expect(htmlPt).toContain("90 dias");
    expect(htmlPt).toContain("180 dias");
    expect(htmlPt).toContain("365 dias");
    expect(htmlPt).toContain("Revogar tokens");
    expect(htmlPt).toContain("https://portal.example/api/mcp");
    expect(htmlPt).toContain("get_profile");
    expect(htmlPt).toContain("score_job");
    expect(htmlPt).toContain("save_draft");
    expect(htmlPt).not.toContain('data-testid="generated-token-panel"');

    const htmlEn = renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale: "en", messages: getDictionary("en") },
        createElement(BotIntegrationClient, {
          userName: "Ada Lovelace",
          userEmail: "ada@example.com",
          fallbackOrigin: "https://portal.example",
        })
      )
    );

    expect(htmlEn).toContain("Integration");
    expect(htmlEn).toContain("Generate token");
    expect(htmlEn).toContain("90 days");
  });

  it("createApiToken obtém CSRF e envia POST /api/v1/me/api-token com expiresInDays", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ csrfToken: "csrf-token-123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            token: "radardev_v1.payload.sig",
            tokenType: "Bearer",
            expiresAt: "2027-03-11T15:00:00.000Z",
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
      );

    const client = createAuthApiClient(fetchMock);
    const result = await client.createApiToken({ expiresInDays: 90 });

    expect(result).toEqual({
      ok: true,
      status: 200,
      data: {
        token: "radardev_v1.payload.sig",
        tokenType: "Bearer",
        expiresAt: "2027-03-11T15:00:00.000Z",
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/csrf");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/me/api-token");
    const postInit = fetchMock.mock.calls[1]?.[1];
    expect(postInit?.method).toBe("POST");
    expect(postInit?.headers).toMatchObject({
      "X-CSRF-Token": "csrf-token-123",
    });
    expect(postInit?.body).toBe(JSON.stringify({ expiresInDays: 90 }));
  });

  it("revokeApiTokens obtém CSRF e envia DELETE /api/v1/me/api-token", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ csrfToken: "csrf-token-456" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            revokedAt: "2026-12-12T17:00:00.000Z",
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        )
      );

    const client = createAuthApiClient(fetchMock);
    const result = await client.revokeApiTokens();

    expect(result).toEqual({
      ok: true,
      status: 200,
      data: {
        revokedAt: "2026-12-12T17:00:00.000Z",
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/v1/auth/csrf");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/v1/me/api-token");
    const deleteInit = fetchMock.mock.calls[1]?.[1];
    expect(deleteInit?.method).toBe("DELETE");
    expect(deleteInit?.headers).toMatchObject({
      "X-CSRF-Token": "csrf-token-456",
    });
  });
});
