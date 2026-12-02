import "server-only";

import type {
  AuthenticatedSessionContext,
  AuthenticatedSessionUser,
  VerifiedSessionContext,
} from "../../db/contracts.ts";
import { UnauthorizedError, ValidationError } from "../../lib/errors.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

// Registro opaco em memória: somente a DAL pode emitir contextos verificados.
const verifiedContextRegistry = new WeakSet<VerifiedSessionContext>();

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

export function issueVerifiedSessionContext(input: {
  user: AuthenticatedSessionUser;
  sessionId: string;
  expiresAt: Date;
  lastSeenAt: Date;
  tokenHash: string;
  dbNow: Date;
}): VerifiedSessionContext {
  assertValidAuthenticatedContext(
    {
      userId: input.user.id,
      sessionId: input.sessionId,
      expiresAt: input.expiresAt,
    },
    input.dbNow
  );

  if (!SHA256_HEX_REGEX.test(input.tokenHash)) {
    throw new UnauthorizedError("Sessão inválida.");
  }

  const context: VerifiedSessionContext = Object.freeze({
    userId: input.user.id,
    sessionId: input.sessionId,
    expiresAt: new Date(input.expiresAt.getTime()),
    lastSeenAt: new Date(input.lastSeenAt.getTime()),
    tokenHash: input.tokenHash,
    user: Object.freeze({
      id: input.user.id,
      name: input.user.name,
      email: input.user.email,
    }),
  });

  verifiedContextRegistry.add(context);
  return context;
}

export function isVerifiedSessionContext(
  value: unknown
): value is VerifiedSessionContext {
  return (
    typeof value === "object" &&
    value !== null &&
    verifiedContextRegistry.has(value as VerifiedSessionContext)
  );
}

export function assertVerifiedSessionContext(
  value: unknown
): VerifiedSessionContext {
  if (!isVerifiedSessionContext(value)) {
    throw new UnauthorizedError(
      "Contexto de sessão não foi verificado pela camada de dados."
    );
  }
  return value;
}
