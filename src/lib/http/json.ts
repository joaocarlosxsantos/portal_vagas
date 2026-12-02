import "server-only";

import { NextResponse } from "next/server";
import type { z } from "zod";
import {
  PayloadTooLargeError,
  UnsupportedMediaTypeError,
  ValidationError,
} from "../errors.ts";
import { AUTH_CACHE_CONTROL } from "./error-response.ts";

export const MAX_AUTH_BODY_BYTES = 8 * 1024; // 8 KiB
const SAFE_FIELD_KEY_REGEX = /^[a-zA-Z0-9_]{1,40}$/;

function isJsonContentType(headerValue: string | null): boolean {
  if (!headerValue) {
    return false;
  }
  const mediaType = headerValue.split(";", 1)[0]?.trim().toLowerCase();
  return mediaType === "application/json";
}

function formatZodFields(issues: readonly z.core.$ZodIssue[]): Record<string, string> {
  const fields: Record<string, string> = {};

  for (const issue of issues) {
    if (issue.code === "unrecognized_keys" && "keys" in issue && Array.isArray(issue.keys)) {
      for (const rawKey of issue.keys) {
        const key =
          typeof rawKey === "string" && SAFE_FIELD_KEY_REGEX.test(rawKey)
            ? rawKey
            : "_extra";
        if (!(key in fields)) {
          fields[key] = "Campo não permitido.";
        }
      }
      continue;
    }

    const firstPath = issue.path[0];
    const key =
      typeof firstPath === "string" && SAFE_FIELD_KEY_REGEX.test(firstPath)
        ? firstPath
        : "_body";

    if (!(key in fields)) {
      fields[key] = issue.message || "Valor inválido.";
    }
  }

  return fields;
}

export async function parseJsonBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  maxBytes: number = MAX_AUTH_BODY_BYTES
): Promise<z.infer<T>> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    throw new UnsupportedMediaTypeError();
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new ValidationError("Cabeçalho Content-Length inválido.");
    }
    const declaredLength = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(declaredLength) || declaredLength > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  if (!request.body) {
    throw new ValidationError("Corpo JSON obrigatório.");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw error;
    }
    throw new ValidationError("Não foi possível ler o corpo da requisição.", error);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(combined);
  } catch {
    throw new ValidationError("Corpo da requisição não está em UTF-8 válido.");
  }

  if (rawText.trim().length === 0) {
    throw new ValidationError("Corpo JSON inválido.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    throw new ValidationError("JSON malformado.");
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new ValidationError(
      "Dados de entrada inválidos.",
      undefined,
      formatZodFields(result.error.issues)
    );
  }

  return result.data;
}

export function jsonNoStore(
  body: unknown,
  status: number = 200,
  extraHeaders?: HeadersInit
): NextResponse {
  const headers = new Headers(extraHeaders);
  headers.set("Cache-Control", AUTH_CACHE_CONTROL);
  return NextResponse.json(body, { status, headers });
}

export function emptyNoStore(
  status: number = 204,
  extraHeaders?: HeadersInit
): NextResponse {
  const headers = new Headers(extraHeaders);
  headers.set("Cache-Control", AUTH_CACHE_CONTROL);
  return new NextResponse(null, { status, headers });
}
