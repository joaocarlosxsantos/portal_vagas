import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError, NotFoundError } from "@/lib/errors";
import { toErrorResponse } from "@/lib/http/error-response";

describe("toErrorResponse", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mapeia ConfigError para 503 sem expor as chaves de configuração", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = toErrorResponse(
      new ConfigError(["CRON_SECRET"], "Configuração inválida na seção security."),
      "req-config"
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({
      error: {
        code: "service_unavailable",
        message: "Serviço temporariamente indisponível.",
      },
      requestId: "req-config",
    });
    expect(JSON.stringify(body)).not.toContain("CRON_SECRET");
  });

  it("mantém o status de AppError e devolve só a mensagem segura", async () => {
    const response = toErrorResponse(
      new NotFoundError("Vaga não encontrada.", new Error("SELECT detalhe interno")),
      "req-app"
    );

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body.error.message).toBe("Vaga não encontrada.");
    expect(JSON.stringify(body)).not.toContain("SELECT");
  });

  it("erro desconhecido gera 500 genérico, sem vazar a mensagem interna, com no-store", async () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = toErrorResponse(
      new Error("password=hunter2 em tabela users"),
      "req-unknown"
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = await response.json();
    expect(body).toEqual({
      error: {
        code: "internal_error",
        message: "Não foi possível processar a requisição.",
      },
      requestId: "req-unknown",
    });
    expect(JSON.stringify(body)).not.toContain("hunter2");
    expect(consoleSpy).toHaveBeenCalled();
  });
});
