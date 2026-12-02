import "server-only";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import {
  AppError,
  ConfigError,
  MethodNotAllowedError,
  RateLimitError,
} from "../errors.ts";

export const AUTH_CACHE_CONTROL = "private, no-store";

const DB_UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "ECONNRESET",
  "EPIPE",
  "EHOSTUNREACH",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "53300",
  "57P01",
  "57P02",
  "57P03",
]);

export function createRequestId(): string {
  return randomUUID();
}

export function isDatabaseUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }

  const candidate = error as {
    code?: unknown;
    message?: unknown;
    errors?: unknown;
    cause?: unknown;
  };

  if (typeof candidate.code === "string" && DB_UNAVAILABLE_CODES.has(candidate.code)) {
    return true;
  }

  if (Array.isArray(candidate.errors)) {
    if (candidate.errors.some((item) => isDatabaseUnavailableError(item))) {
      return true;
    }
  }

  if (candidate.cause && isDatabaseUnavailableError(candidate.cause)) {
    return true;
  }

  if (typeof candidate.message === "string") {
    const msg = candidate.message.toLowerCase();
    if (
      msg.includes("connection terminated") ||
      msg.includes("timeout exceeded when trying to connect") ||
      msg.includes("the database system is starting up") ||
      msg.includes("sorry, too many clients")
    ) {
      return true;
    }
  }

  return false;
}

function buildHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Cache-Control", AUTH_CACHE_CONTROL);
  return headers;
}

export function toErrorResponse(
  error: unknown,
  requestId: string = createRequestId(),
  extraHeaders?: HeadersInit
): NextResponse {
  const headers = buildHeaders(extraHeaders);

  if (error instanceof ConfigError) {
    console.error("[auth] config_error", { requestId, keys: error.keys });
    return NextResponse.json(
      {
        error: {
          code: "service_unavailable",
          message: "Serviço temporariamente indisponível.",
        },
        requestId,
      },
      { status: 503, headers }
    );
  }

  if (error instanceof AppError) {
    if (error instanceof MethodNotAllowedError) {
      headers.set("Allow", error.allowedMethods.join(", "));
    } else if (error instanceof RateLimitError) {
      headers.set("Retry-After", String(error.retryAfterSeconds));
    }

    const payloadError: {
      code: string;
      message: string;
      fields?: Record<string, string>;
    } = {
      code: error.code,
      message: error.safeMessage,
    };

    if (error.fields && Object.keys(error.fields).length > 0) {
      payloadError.fields = error.fields;
    }

    return NextResponse.json(
      {
        error: payloadError,
        requestId,
      },
      { status: error.statusCode, headers }
    );
  }

  if (isDatabaseUnavailableError(error)) {
    const pgCode =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "db_unavailable")
        : "db_unavailable";
    console.error("[auth] service_unavailable", { requestId, code: pgCode });
    return NextResponse.json(
      {
        error: {
          code: "service_unavailable",
          message: "Serviço temporariamente indisponível.",
        },
        requestId,
      },
      { status: 503, headers }
    );
  }

  const errorName =
    error instanceof Error ? error.name : "UnknownError";
  console.error("[auth] internal_error", { requestId, errorName });

  return NextResponse.json(
    {
      error: {
        code: "internal_error",
        message: "Não foi possível processar a requisição.",
      },
      requestId,
    },
    { status: 500, headers }
  );
}

export function methodNotAllowedResponse(
  allowedMethods: readonly string[]
): NextResponse {
  return toErrorResponse(
    new MethodNotAllowedError(allowedMethods),
    createRequestId()
  );
}

export async function withAuthRoute(
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const requestId = createRequestId();
  try {
    return await handler();
  } catch (error) {
    return toErrorResponse(error, requestId);
  }
}
