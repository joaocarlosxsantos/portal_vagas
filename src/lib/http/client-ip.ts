import "server-only";

import { isIP } from "node:net";
import { getAppEnv } from "../env.ts";
import { ForbiddenError } from "../errors.ts";

const MAX_FORWARDED_HEADER_LEN = 256;
const MAX_SINGLE_IP_LEN = 45;
const LOCAL_TEST_FALLBACK_IP = "127.0.0.1";

export function resolveClientIp(
  request: Request,
  options?: { env?: NodeJS.ProcessEnv; testIp?: string }
): string {
  const env = options?.env ?? process.env;
  const appEnv = getAppEnv(env).APP_ENV;

  // Em ambiente local/test, nunca confiar em headers encaminhados de internet.
  if (appEnv === "local" || appEnv === "test") {
    if (options?.testIp !== undefined) {
      const candidate = options.testIp.trim();
      if (candidate.length === 0 || candidate.length > MAX_SINGLE_IP_LEN || isIP(candidate) === 0) {
        throw new ForbiddenError("Identidade de IP de teste inválida.", "origin_forbidden");
      }
      return candidate;
    }
    return LOCAL_TEST_FALLBACK_IP;
  }

  // x-vercel-forwarded-for só é confiável atrás da edge da Vercel; fora dela o cliente forja o cabeçalho.
  // Fora da Vercel falha fechado (mesmo erro do cabeçalho ausente), sem IP forjável.
  const rawHeader =
    env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") : null;
  if (!rawHeader || rawHeader.length > MAX_FORWARDED_HEADER_LEN) {
    throw new ForbiddenError(
      "Cabeçalho de IP confiável ausente ou inválido.",
      "origin_forbidden"
    );
  }

  const firstEntry = rawHeader.split(",", 1)[0]?.trim() ?? "";
  if (
    firstEntry.length === 0 ||
    firstEntry.length > MAX_SINGLE_IP_LEN ||
    isIP(firstEntry) === 0
  ) {
    throw new ForbiddenError(
      "Endereço IP do cliente inválido.",
      "origin_forbidden"
    );
  }

  return firstEntry;
}
