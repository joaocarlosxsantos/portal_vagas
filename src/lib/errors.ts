export type AppErrorCode =
  | "config_error"
  | "validation_error"
  | "unauthorized"
  | "forbidden"
  | "origin_forbidden"
  | "csrf_invalid"
  | "not_found"
  | "method_not_allowed"
  | "conflict"
  | "payload_too_large"
  | "unsupported_media_type"
  | "rate_limited"
  | "service_unavailable"
  | "sync_disabled"
  | "not_implemented";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly safeMessage: string;
  readonly fields?: Record<string, string>;

  constructor(options: {
    code: AppErrorCode;
    statusCode: number;
    safeMessage: string;
    fields?: Record<string, string>;
    cause?: unknown;
  }) {
    super(options.safeMessage, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.safeMessage = options.safeMessage;
    this.fields = options.fields;
  }
}

export class ConfigError extends AppError {
  readonly keys: readonly string[];

  constructor(keys: readonly string[], safeMessage: string, cause?: unknown) {
    super({
      code: "config_error",
      statusCode: 500,
      safeMessage,
      cause,
    });
    this.keys = keys;
  }
}

export class ValidationError extends AppError {
  constructor(
    safeMessage: string,
    cause?: unknown,
    fields?: Record<string, string>
  ) {
    super({
      code: "validation_error",
      statusCode: 400,
      safeMessage,
      fields,
      cause,
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(
    safeMessage = "Autenticação necessária ou sessão inválida.",
    cause?: unknown
  ) {
    super({
      code: "unauthorized",
      statusCode: 401,
      safeMessage,
      cause,
    });
  }
}

export class ForbiddenError extends AppError {
  constructor(
    safeMessage = "Acesso negado.",
    code: "forbidden" | "origin_forbidden" | "csrf_invalid" = "forbidden",
    cause?: unknown
  ) {
    super({
      code,
      statusCode: 403,
      safeMessage,
      cause,
    });
  }
}

export class NotFoundError extends AppError {
  constructor(safeMessage = "Recurso não encontrado.", cause?: unknown) {
    super({
      code: "not_found",
      statusCode: 404,
      safeMessage,
      cause,
    });
  }
}

export class MethodNotAllowedError extends AppError {
  readonly allowedMethods: readonly string[];

  constructor(allowedMethods: readonly string[]) {
    super({
      code: "method_not_allowed",
      statusCode: 405,
      safeMessage: "Método HTTP não permitido para este recurso.",
    });
    this.allowedMethods = allowedMethods;
  }
}

export class ConflictError extends AppError {
  constructor(safeMessage = "Conflito ao processar a requisição.", cause?: unknown) {
    super({
      code: "conflict",
      statusCode: 409,
      safeMessage,
      cause,
    });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(safeMessage = "Corpo da requisição excede o limite permitido.", cause?: unknown) {
    super({
      code: "payload_too_large",
      statusCode: 413,
      safeMessage,
      cause,
    });
  }
}

export class UnsupportedMediaTypeError extends AppError {
  constructor(
    safeMessage = "Content-Type deve ser application/json.",
    cause?: unknown
  ) {
    super({
      code: "unsupported_media_type",
      statusCode: 415,
      safeMessage,
      cause,
    });
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(
    retryAfterSeconds: number,
    safeMessage = "Muitas tentativas. Aguarde antes de tentar novamente.",
    cause?: unknown
  ) {
    super({
      code: "rate_limited",
      statusCode: 429,
      safeMessage,
      cause,
    });
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    safeMessage = "Serviço temporariamente indisponível.",
    cause?: unknown,
    code: "service_unavailable" | "sync_disabled" = "service_unavailable"
  ) {
    super({
      code,
      statusCode: 503,
      safeMessage,
      cause,
    });
  }
}
