import "server-only";

import { getAppEnv } from "../../lib/env.ts";
import { ForbiddenError } from "../../lib/errors.ts";

export function assertAllowedMutationOrigin(
  request: Request,
  env: NodeJS.ProcessEnv = process.env
): void {
  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();

  if (secFetchSite === "cross-site") {
    throw new ForbiddenError(
      "Requisição cross-site recusada.",
      "origin_forbidden"
    );
  }

  const expectedOrigin = getAppEnv(env).APP_ORIGIN;
  const originHeader = request.headers.get("origin");

  if (!originHeader || originHeader === "null" || originHeader !== expectedOrigin) {
    throw new ForbiddenError(
      "Origem da requisição não autorizada.",
      "origin_forbidden"
    );
  }
}
