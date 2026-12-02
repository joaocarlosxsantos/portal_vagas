import "server-only";

import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import { createSessionAndEnforceLimit } from "../../db/repositories/sessions.ts";
import { findUserByNormalizedEmail } from "../../db/repositories/users.ts";
import { UnauthorizedError } from "../../lib/errors.ts";
import { resolveClientIp } from "../../lib/http/client-ip.ts";
import { jsonNoStore, parseJsonBody } from "../../lib/http/json.ts";
import {
  runWithHashBudget,
  type HashBudgetRunner,
} from "../security/hash-budget.ts";
import { enforceLoginRateLimits } from "../security/rate-limit.ts";
import {
  appendSetCookieHeaders,
  resolveCookieProfile,
  serializeSetCookie,
} from "./cookies.ts";
import { assertRequestCsrf, issueCsrfPair } from "./csrf.ts";
import { assertAllowedMutationOrigin } from "./origin.ts";
import { scryptPasswordHasher, type PasswordHasher } from "./password.ts";
import { loginInputSchema } from "./schemas.ts";
import {
  computeSessionCookieMaxAgeSeconds,
  generateSessionToken,
  hashSessionToken,
  inspectSessionCookie,
  resolveOptionalSession,
} from "./session.ts";

export interface LoginDeps {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
  clientIp?: string;
  hasher?: PasswordHasher;
  hashBudget?: HashBudgetRunner;
}

export async function handleLoginRequest(
  request: Request,
  deps?: LoginDeps
) {
  const env = deps?.env ?? process.env;
  const pool = deps?.pool ?? getAppPool(env);
  const hasher = deps?.hasher ?? scryptPasswordHasher;
  const hashBudget: HashBudgetRunner =
    deps?.hashBudget ?? ((fn) => runWithHashBudget(fn, { pool, env }));

  assertAllowedMutationOrigin(request, env);

  const activeSession = await resolveOptionalSession(request, {
    pool,
    env,
    failOnAmbiguous: true,
  });

  assertRequestCsrf(request, {
    expectedSessionTokenHash: activeSession?.tokenHash ?? null,
    env,
  });

  const input = await parseJsonBody(request, loginInputSchema);

  const clientIp = resolveClientIp(request, { env, testIp: deps?.clientIp });
  await enforceLoginRateLimits(
    { clientIp, normalizedEmail: input.email },
    { pool, env }
  );

  const user = await findUserByNormalizedEmail(pool, input.email);

  // Verificação de senha sempre fora de transação DB, com custo igual para conta ausente.
  const passwordValid = await hashBudget(async () => {
    if (!user || !user.active) {
      await hasher.verifyDummyPassword(input.password);
      return false;
    }
    return hasher.verifyPassword(input.password, user.passwordHash);
  });

  if (!passwordValid || !user) {
    throw new UnauthorizedError("E-mail ou senha inválidos.");
  }

  const previousCookieLookup = inspectSessionCookie(request, env);
  const previousTokenHash =
    previousCookieLookup.status === "present"
      ? previousCookieLookup.tokenHash
      : null;

  const newSessionToken = generateSessionToken();
  const newTokenHash = hashSessionToken(newSessionToken);

  const createdSession = await createSessionAndEnforceLimit(pool, {
    userId: user.id,
    expectedPasswordHash: user.passwordHash,
    newTokenHash,
    previousTokenHash,
  });

  if (!createdSession) {
    throw new UnauthorizedError("E-mail ou senha inválidos.");
  }

  const profile = resolveCookieProfile(env);
  const sessionMaxAge = computeSessionCookieMaxAgeSeconds(
    createdSession.expiresAt,
    createdSession.dbNow
  );
  const rotatedCsrf = issueCsrfPair({
    sessionTokenHash: newTokenHash,
    now: createdSession.dbNow,
    env,
  });

  const headers = appendSetCookieHeaders(new Headers(), [
    serializeSetCookie({
      name: profile.sessionCookieName,
      value: newSessionToken,
      maxAgeSeconds: sessionMaxAge,
      secure: profile.secure,
    }),
    serializeSetCookie({
      name: profile.csrfCookieName,
      value: rotatedCsrf.cookieValue,
      maxAgeSeconds: rotatedCsrf.maxAgeSeconds,
      secure: profile.secure,
    }),
  ]);

  return jsonNoStore(
    {
      user: {
        id: createdSession.userId,
        name: createdSession.userName,
        email: createdSession.userEmail,
      },
      session: {
        expiresAt: createdSession.expiresAt.toISOString(),
      },
      recoveryAvailable: false,
    },
    200,
    headers
  );
}
