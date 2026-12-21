import {
  RateLimitError,
  ServiceUnavailableError,
  ValidationError,
} from "@/lib/errors";
import { redactAiSecrets } from "@/services/ai/crypto";
import type { AiProvider } from "@/services/ai/schemas";

export const AI_PROVIDER_ENDPOINTS: Record<AiProvider, string> = {
  openai: "https://api.openai.com/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
};

export const AI_PROVIDER_MODELS: Record<AiProvider, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
};

export const AI_PROVIDER_TIMEOUT_MS = 20_000;
export const AI_PROVIDER_MAX_OUTPUT_TOKENS = 1_800;

export interface CallAiProviderInput {
  provider: AiProvider;
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
}

export interface CallAiProviderOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export async function callAiProvider(
  input: CallAiProviderInput,
  options?: CallAiProviderOptions
): Promise<string> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? AI_PROVIDER_TIMEOUT_MS;
  const endpoint = AI_PROVIDER_ENDPOINTS[input.provider];
  const model = AI_PROVIDER_MODELS[input.provider];

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };

  let body: string;
  if (input.provider === "openai") {
    headers.authorization = `Bearer ${input.apiKey}`;
    body = JSON.stringify({
      model,
      max_tokens: AI_PROVIDER_MAX_OUTPUT_TOKENS,
      temperature: 0.3,
      messages: [
        { role: "system", content: input.systemPrompt },
        { role: "user", content: input.userPrompt },
      ],
    });
  } else {
    headers["x-api-key"] = input.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    body = JSON.stringify({
      model,
      max_tokens: AI_PROVIDER_MAX_OUTPUT_TOKENS,
      temperature: 0.3,
      system: input.systemPrompt,
      messages: [{ role: "user", content: input.userPrompt }],
    });
  }

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const safeMsg = redactAiSecrets(
      err instanceof Error ? err.message : "Falha de rede",
      [input.apiKey]
    );
    throw new ServiceUnavailableError(
      `Falha ao comunicar com o provedor de IA (${safeMsg}).`
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new ValidationError(
        "Chave de API rejeitada pelo provedor escolhido."
      );
    }
    if (response.status === 429) {
      throw new RateLimitError(
        60,
        "Limite de requisições atingido no provedor de IA. Tente novamente em instantes."
      );
    }
    throw new ServiceUnavailableError(
      `Provedor de IA retornou erro HTTP ${response.status}.`
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ServiceUnavailableError(
      "Resposta inválida recebida do provedor de IA."
    );
  }

  const text = extractProviderText(input.provider, payload);
  if (!text) {
    throw new ServiceUnavailableError(
      "Provedor de IA não retornou conteúdo textual."
    );
  }

  return text;
}

function extractProviderText(provider: AiProvider, payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return "";
  }

  if (provider === "openai") {
    const choices = (payload as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || choices.length === 0) return "";
    const first = choices[0] as { message?: { content?: unknown } };
    return typeof first?.message?.content === "string"
      ? first.message.content.trim()
      : "";
  }

  const content = (payload as { content?: unknown }).content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (
      item &&
      typeof item === "object" &&
      (item as { type?: unknown }).type === "text" &&
      typeof (item as { text?: unknown }).text === "string"
    ) {
      parts.push((item as { text: string }).text);
    }
  }
  return parts.join("\n").trim();
}
