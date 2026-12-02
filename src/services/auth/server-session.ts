import "server-only";

import { cookies } from "next/headers";
import type { VerifiedSessionContext } from "../../db/contracts.ts";
import { ConfigError, ServiceUnavailableError, UnauthorizedError } from "../../lib/errors.ts";
import { isDatabaseUnavailableError } from "../../lib/http/error-response.ts";
import { resolveCookieProfile } from "./cookies.ts";
import { resolveOptionalSession } from "./session.ts";

export async function getServerOptionalSession(): Promise<VerifiedSessionContext | null> {
  let cookieName: string;
  try {
    cookieName = resolveCookieProfile().sessionCookieName;
  } catch {
    return null;
  }

  const cookieStore = await cookies();
  const matchingCookies = cookieStore.getAll(cookieName);
  if (matchingCookies.length !== 1) {
    return null;
  }

  const rawToken = matchingCookies[0]?.value;
  if (!rawToken) {
    return null;
  }

  const syntheticRequest = new Request("http://localhost.internal/", {
    headers: {
      cookie: `${cookieName}=${rawToken}`,
    },
  });

  try {
    return await resolveOptionalSession(syntheticRequest, {
      failOnAmbiguous: true,
    });
  } catch (error) {
    if (
      error instanceof ConfigError ||
      error instanceof UnauthorizedError ||
      error instanceof ServiceUnavailableError ||
      isDatabaseUnavailableError(error)
    ) {
      return null;
    }
    throw error;
  }
}
