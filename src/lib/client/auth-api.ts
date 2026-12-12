export interface AuthUserDto {
  id: string;
  name: string;
  email: string;
}

export interface LoginSuccessDto {
  user: AuthUserDto;
  session: {
    expiresAt: string;
  };
  recoveryAvailable: false;
}

export interface RegisterSuccessDto {
  message: string;
  recoveryAvailable: false;
}

export interface CreateApiTokenSuccessDto {
  token: string;
  tokenType: "Bearer";
  expiresAt: string;
}

export interface RevokeApiTokensSuccessDto {
  revokedAt: string;
}

export interface AuthApiError {
  ok: false;
  status: number;
  code: string;
  message: string;
  fields?: Record<string, string>;
  retryAfterSeconds?: number;
}

export type AuthApiResult<T> =
  | { ok: true; status: number; data: T }
  | AuthApiError;

interface RawErrorPayload {
  error?: {
    code?: string;
    message?: string;
    fields?: Record<string, string>;
  };
}

const DEFAULT_TIMEOUT_MS = 12_000;

export function createAuthApiClient(
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  timeoutMs: number = DEFAULT_TIMEOUT_MS
) {
  // Token CSRF mantido exclusivamente em memória (closure), nunca em Storage persistente.
  let csrfTokenInMemory: string | null = null;

  async function timedFetch(
    input: string,
    init: RequestInit
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(input, {
        ...init,
        credentials: "same-origin",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function safeParseJson(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  function parseRetryAfter(response: Response): number | undefined {
    const raw = response.headers.get("retry-after");
    if (!raw || !/^\d+$/.test(raw.trim())) {
      return undefined;
    }
    const seconds = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  }

  function toErrorResult(
    response: Response,
    payload: unknown
  ): AuthApiError {
    const parsed = (payload ?? {}) as RawErrorPayload;
    const code =
      typeof parsed.error?.code === "string"
        ? parsed.error.code
        : `http_${response.status}`;
    const retryAfterSeconds = parseRetryAfter(response);

    let message =
      typeof parsed.error?.message === "string" &&
      parsed.error.message.trim().length > 0
        ? parsed.error.message
        : "Não foi possível concluir a operação. Tente novamente.";

    if (response.status === 401) {
      message =
        typeof parsed.error?.message === "string" &&
        parsed.error.message.trim().length > 0
          ? parsed.error.message
          : "Sua sessão expirou. Entre novamente para continuar.";
    } else if (response.status === 429) {
      message = retryAfterSeconds
        ? `Muitas tentativas seguidas. Aguarde ${retryAfterSeconds}s e tente novamente.`
        : "Muitas tentativas seguidas. Aguarde alguns segundos e tente novamente.";
    } else if (response.status >= 500) {
      message =
        "Serviço temporariamente indisponível. Aguarde instantes e tente novamente.";
    }

    return {
      ok: false,
      status: response.status,
      code,
      message,
      fields: parsed.error?.fields,
      retryAfterSeconds,
    };
  }

  async function ensureCsrfToken(
    forceRefresh = false
  ): Promise<string | AuthApiError> {
    if (!forceRefresh && csrfTokenInMemory) {
      return csrfTokenInMemory;
    }

    let response: Response;
    try {
      response = await timedFetch("/api/v1/auth/csrf", {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      });
    } catch (error) {
      const isAbort =
        error instanceof Error && error.name === "AbortError";
      return {
        ok: false,
        status: 0,
        code: isAbort ? "timeout" : "network_error",
        message: isAbort
          ? "A conexão demorou mais que o esperado. Tente novamente."
          : "Falha de conexão com o servidor. Confira sua rede e tente novamente.",
      };
    }

    const payload = await safeParseJson(response);
    if (!response.ok) {
      return toErrorResult(response, payload);
    }

    const token = (payload as { csrfToken?: unknown } | null)?.csrfToken;
    if (typeof token !== "string" || token.length === 0) {
      return {
        ok: false,
        status: 500,
        code: "invalid_csrf_response",
        message:
          "Não foi possível validar a segurança da sessão. Recarregue a página.",
      };
    }

    csrfTokenInMemory = token;
    return token;
  }

  async function getJson<T>(url: string): Promise<AuthApiResult<T>> {
    let response: Response;
    try {
      response = await timedFetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      });
    } catch (error) {
      const isAbort = error instanceof Error && error.name === "AbortError";
      return {
        ok: false,
        status: 0,
        code: isAbort ? "timeout" : "network_error",
        message: isAbort
          ? "A consulta demorou mais que o esperado. Tente novamente."
          : "Falha de conexão com o servidor. Confira sua rede e tente novamente.",
      };
    }

    const payload = await safeParseJson(response);
    if (!response.ok) {
      return toErrorResult(response, payload);
    }

    return {
      ok: true,
      status: response.status,
      data: payload as T,
    };
  }

  async function mutateWithCsrf<T>(
    method: "POST" | "PUT" | "PATCH" | "DELETE",
    url: string,
    body: Record<string, unknown>,
    options?: { clearCsrfOnSuccess?: boolean }
  ): Promise<AuthApiResult<T>> {
    let tokenOrErr = await ensureCsrfToken(false);
    if (typeof tokenOrErr !== "string") {
      return tokenOrErr;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        response = await timedFetch(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-CSRF-Token": tokenOrErr,
          },
          body: JSON.stringify(body),
        });
      } catch (error) {
        const isAbort =
          error instanceof Error && error.name === "AbortError";
        return {
          ok: false,
          status: 0,
          code: isAbort ? "timeout" : "network_error",
          message: isAbort
            ? "A conexão demorou mais que o esperado. Tente novamente."
            : "Falha de conexão com o servidor. Confira sua rede e tente novamente.",
        };
      }

      if (response.status === 204) {
        if (options?.clearCsrfOnSuccess) {
          csrfTokenInMemory = null;
        }
        return {
          ok: true,
          status: 204,
          data: undefined as T,
        };
      }

      const payload = await safeParseJson(response);
      if (response.ok) {
        if (options?.clearCsrfOnSuccess) {
          csrfTokenInMemory = null;
        }
        return {
          ok: true,
          status: response.status,
          data: payload as T,
        };
      }

      const errorResult = toErrorResult(response, payload);
      // Renova CSRF no máximo uma vez se o token expirou; nunca reenvia em outras falhas.
      if (
        attempt === 0 &&
        response.status === 403 &&
        errorResult.code === "csrf_invalid"
      ) {
        csrfTokenInMemory = null;
        tokenOrErr = await ensureCsrfToken(true);
        if (typeof tokenOrErr !== "string") {
          return tokenOrErr;
        }
        continue;
      }

      return errorResult;
    }

    return {
      ok: false,
      status: 403,
      code: "csrf_invalid",
      message:
        "Token de segurança expirado. Recarregue a página e tente novamente.",
    };
  }

  return {
    getCachedCsrfToken(): string | null {
      return csrfTokenInMemory;
    },
    clearCsrfToken(): void {
      csrfTokenInMemory = null;
    },
    prefetchCsrf(): Promise<string | AuthApiError> {
      return ensureCsrfToken(false);
    },
    getJson,
    mutateWithCsrf,
    register(input: {
      name: string;
      email: string;
      password: string;
    }): Promise<AuthApiResult<RegisterSuccessDto>> {
      return mutateWithCsrf<RegisterSuccessDto>(
        "POST",
        "/api/v1/auth/register",
        input
      );
    },
    login(input: {
      email: string;
      password: string;
    }): Promise<AuthApiResult<LoginSuccessDto>> {
      return mutateWithCsrf<LoginSuccessDto>(
        "POST",
        "/api/v1/auth/login",
        input,
        { clearCsrfOnSuccess: true }
      );
    },
    logout(): Promise<AuthApiResult<void>> {
      return mutateWithCsrf<void>(
        "POST",
        "/api/v1/auth/logout",
        {},
        { clearCsrfOnSuccess: true }
      );
    },
    createApiToken(input: {
      expiresInDays: number;
    }): Promise<AuthApiResult<CreateApiTokenSuccessDto>> {
      return mutateWithCsrf<CreateApiTokenSuccessDto>(
        "POST",
        "/api/v1/me/api-token",
        input
      );
    },
    revokeApiTokens(): Promise<AuthApiResult<RevokeApiTokensSuccessDto>> {
      return mutateWithCsrf<RevokeApiTokensSuccessDto>(
        "DELETE",
        "/api/v1/me/api-token",
        {}
      );
    },
  };
}

export const authApiClient = createAuthApiClient();
