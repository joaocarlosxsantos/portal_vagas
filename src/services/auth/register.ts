import "server-only";

import type { Pool } from "pg";
import { getAppPool } from "../../db/client.ts";
import { insertUserIfAbsent } from "../../db/repositories/users.ts";
import { resolveClientIp } from "../../lib/http/client-ip.ts";
import { jsonNoStore, parseJsonBody } from "../../lib/http/json.ts";
import {
  runWithHashBudget,
  type HashBudgetRunner,
} from "../security/hash-budget.ts";
import { enforceRegisterRateLimits } from "../security/rate-limit.ts";
import { assertRequestCsrf } from "./csrf.ts";
import { assertAllowedMutationOrigin } from "./origin.ts";
import { scryptPasswordHasher, type PasswordHasher } from "./password.ts";
import { registerInputSchema } from "./schemas.ts";
import { resolveOptionalSession } from "./session.ts";

export const REGISTER_ACCEPTED_MESSAGE =
  "Cadastro recebido. Acesse com seu e-mail e senha.";

export interface RegisterDeps {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
  clientIp?: string;
  hasher?: PasswordHasher;
  hashBudget?: HashBudgetRunner;
}

export async function handleRegisterRequest(
  request: Request,
  deps?: RegisterDeps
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

  const input = await parseJsonBody(request, registerInputSchema);

  const clientIp = resolveClientIp(request, { env, testIp: deps?.clientIp });
  await enforceRegisterRateLimits(
    { clientIp, normalizedEmail: input.email },
    { pool, env }
  );

  // Scrypt executa fora de qualquer transação DB e dentro do orçamento de hash.
  const passwordHash = await hashBudget(() =>
    hasher.hashPassword(input.password)
  );

  await insertUserIfAbsent(pool, {
    name: input.name,
    emailNormalized: input.email,
    passwordHash,
  });

  return jsonNoStore(
    {
      message: REGISTER_ACCEPTED_MESSAGE,
      recoveryAvailable: false,
    },
    202
  );
}
