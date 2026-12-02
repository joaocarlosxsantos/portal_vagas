import "server-only";

import type { AuthenticatedSessionContext } from "../../db/contracts.ts";
import { ValidationError } from "../../lib/errors.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertValidAuthenticatedContext(
  context: AuthenticatedSessionContext,
  now: Date = new Date()
): AuthenticatedSessionContext {
  if (!UUID_REGEX.test(context.userId)) {
    throw new ValidationError("Contexto autenticado inválido: userId inválido.");
  }

  if (!UUID_REGEX.test(context.sessionId)) {
    throw new ValidationError(
      "Contexto autenticado inválido: sessionId inválido."
    );
  }

  if (
    !(context.expiresAt instanceof Date) ||
    Number.isNaN(context.expiresAt.getTime()) ||
    context.expiresAt.getTime() <= now.getTime()
  ) {
    throw new ValidationError("Sessão autenticada expirada ou inválida.");
  }

  return context;
}
