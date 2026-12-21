import { describe, expect, it, vi } from "vitest";
import {
  AI_PROVIDER_ENDPOINTS,
  AI_PROVIDER_MAX_OUTPUT_TOKENS,
  callAiProvider,
} from "@/services/ai/providers";

describe("ai providers (anti-SSRF, fixed URLs, no redirect, no key leak)", () => {
  it("usa endpoints fixos para openai e anthropic e redirect: error", async () => {
    expect(AI_PROVIDER_ENDPOINTS.openai).toBe(
      "https://api.openai.com/v1/chat/completions"
    );
    expect(AI_PROVIDER_ENDPOINTS.anthropic).toBe(
      "https://api.anthropic.com/v1/messages"
    );

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "# Currículo Melhorado" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const outOpenAi = await callAiProvider(
      {
        provider: "openai",
        apiKey: "sk-test-openai-secret-1234",
        systemPrompt: "Sistema",
        userPrompt: "Dados",
      },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(outOpenAi).toBe("# Currículo Melhorado");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url1, init1] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url1).toBe("https://api.openai.com/v1/chat/completions");
    expect(init1.redirect).toBe("error");
    expect(init1.signal).toBeDefined();
    const body1 = JSON.parse(String(init1.body)) as Record<string, unknown>;
    expect(body1.max_tokens).toBe(AI_PROVIDER_MAX_OUTPUT_TOKENS);

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          content: [{ type: "text", text: "# Carta Melhorada" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const outAnthropic = await callAiProvider(
      {
        provider: "anthropic",
        apiKey: "sk-ant-test-secret-5678",
        systemPrompt: "Sistema",
        userPrompt: "Dados",
      },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );

    expect(outAnthropic).toBe("# Carta Melhorada");
    const [url2, init2] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url2).toBe("https://api.anthropic.com/v1/messages");
    expect(init2.redirect).toBe("error");
    const body2 = JSON.parse(String(init2.body)) as Record<string, unknown>;
    expect(body2.max_tokens).toBe(AI_PROVIDER_MAX_OUTPUT_TOKENS);
  });

  it("trata erro do provedor sem vazar a chave de API", async () => {
    const secretKey = "sk-very-secret-key-9999";
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            message: `Invalid API key provided: Bearer ${secretKey}`,
          },
        }),
        { status: 401, headers: { "content-type": "application/json" } }
      )
    );

    let errMessage = "";
    try {
      await callAiProvider(
        {
          provider: "openai",
          apiKey: secretKey,
          systemPrompt: "Sistema",
          userPrompt: "Dados",
        },
        { fetchImpl: fetchMock as unknown as typeof fetch }
      );
    } catch (err) {
      errMessage = err instanceof Error ? err.message : String(err);
    }

    expect(errMessage).not.toBe("");
    expect(errMessage).not.toContain(secretKey);
  });
});
