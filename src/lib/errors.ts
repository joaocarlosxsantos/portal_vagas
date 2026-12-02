export type AppErrorCode =
  | "config_error"
  | "validation_error"
  | "method_not_allowed"
  | "not_implemented";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly safeMessage: string;

  constructor(options: {
    code: AppErrorCode;
    statusCode: number;
    safeMessage: string;
    cause?: unknown;
  }) {
    super(options.safeMessage, { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.safeMessage = options.safeMessage;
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
  constructor(safeMessage: string, cause?: unknown) {
    super({
      code: "validation_error",
      statusCode: 400,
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
