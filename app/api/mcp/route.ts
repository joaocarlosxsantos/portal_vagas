import { z } from "zod";
import {
  PayloadTooLargeError,
  RateLimitError,
  UnsupportedMediaTypeError,
  ValidationError,
} from "@/lib/errors";
import { parseJsonBody } from "@/lib/http/json";
import {
  EXTERNAL_API_HEADERS,
  authenticateExternalRequest,
} from "@/services/external-api/auth";
import {
  getMcpServerMetadata,
  handleMcpJsonRpcRequest,
  jsonRpcError,
} from "@/services/mcp/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MCP_HEADERS: Record<string, string> = {
  ...EXTERNAL_API_HEADERS,
  "Content-Type": "application/json",
};

function mcpJson(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...MCP_HEADERS, ...extraHeaders },
  });
}

function mcpUnauthorized(): Response {
  return mcpJson(jsonRpcError(null, -32001, "Unauthorized"), 401);
}

const MAX_MCP_BODY_BYTES = 16 * 1024; // 16 KiB
const rawJsonSchema = z.unknown();

function mcpFailure(error: unknown): Response {
  if (error instanceof RateLimitError) {
    return mcpJson(jsonRpcError(null, -32029, "Too many requests"), 429, {
      "Retry-After": String(error.retryAfterSeconds),
    });
  }
  if (error instanceof PayloadTooLargeError) {
    return mcpJson(jsonRpcError(null, -32600, "Payload too large"), 413);
  }
  if (error instanceof UnsupportedMediaTypeError) {
    return mcpJson(jsonRpcError(null, -32700, "Unsupported Media Type"), 415);
  }
  if (error instanceof ValidationError) {
    return mcpJson(jsonRpcError(null, -32700, "Parse error"), 400);
  }
  return mcpInternalError();
}

function mcpInternalError(): Response {
  return mcpJson(jsonRpcError(null, -32603, "Internal error"), 500);
}

export async function POST(request: Request) {
  try {
    const identity = await authenticateExternalRequest(request);
    if (!identity) return mcpUnauthorized();

    const rawBody = await parseJsonBody(
      request,
      rawJsonSchema,
      MAX_MCP_BODY_BYTES
    );

    const result = await handleMcpJsonRpcRequest(rawBody, identity.userId);
    if (result.kind === "notification") {
      return new Response(null, { status: 202, headers: MCP_HEADERS });
    }

    return mcpJson(result.body, result.status);
  } catch (error) {
    return mcpFailure(error);
  }
}

export async function GET(request: Request) {
  try {
    const identity = await authenticateExternalRequest(request);
    if (!identity) return mcpUnauthorized();

    const accept = request.headers.get("accept")?.toLowerCase() ?? "";
    if (accept.includes("text/event-stream")) {
      return mcpJson(
        jsonRpcError(null, -32000, "Method Not Allowed"),
        405,
        { Allow: "POST, DELETE" }
      );
    }

    return mcpJson(getMcpServerMetadata(), 200);
  } catch (error) {
    return mcpFailure(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const identity = await authenticateExternalRequest(request);
    if (!identity) return mcpUnauthorized();

    return mcpJson({ ok: true }, 200);
  } catch (error) {
    return mcpFailure(error);
  }
}
