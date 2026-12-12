import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import { findCatalogJobDetailById } from "@/db/repositories/jobs";
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import { jsonNoStore } from "@/lib/http/json";
import {
  requireSession,
  withAuthenticatedTransaction,
  withExternalUserTransaction,
} from "@/services/auth/dal";
import { inspectSessionCookie } from "@/services/auth/session";
import type { JobDetailResponseDto } from "@/services/jobs/dto";
import { assertUuidParam } from "@/services/jobs/schemas";
import {
  enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit,
} from "@/services/security/rate-limit";

export interface JobDetailRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function getJobDetailForUser(
  userId: string,
  rawJobId: string,
  options: JobDetailRouteOptions = {}
): Promise<JobDetailResponseDto> {
  await enforceAuthenticatedUserRateLimit({ userId }, options);
  const jobId = assertUuidParam(rawJobId, "id");

  return withExternalUserTransaction<JobDetailResponseDto>(
    userId,
    async (tx) => {
      const job = await findCatalogJobDetailById(tx, {
        userId,
        jobId,
      });

      if (!job) {
        throw new NotFoundError("Vaga não encontrada.");
      }

      return { job };
    },
    options
  );
}

export async function handleGetJobDetailRequest(
  request: Request,
  rawJobId: string,
  options: JobDetailRouteOptions = {}
): Promise<NextResponse> {
  const env = options.env ?? process.env;
  const cookieLookup = inspectSessionCookie(request, env);
  if (cookieLookup.status !== "present") {
    throw new UnauthorizedError("Autenticação necessária ou sessão inválida.");
  }

  const url = new URL(request.url);
  if (Array.from(url.searchParams.keys()).length > 0) {
    throw new ValidationError(
      "Parâmetros de consulta não são suportados neste endpoint."
    );
  }

  const jobId = assertUuidParam(rawJobId, "id");

  const session = await requireSession(request, options);
  await enforceAuthenticatedUserReadRateLimit({ userId: session.userId }, options);

  const payload = await withAuthenticatedTransaction<JobDetailResponseDto>(
    request,
    async (tx, context) => {
      const job = await findCatalogJobDetailById(tx, {
        userId: context.userId,
        jobId,
      });

      if (!job) {
        throw new NotFoundError("Vaga não encontrada.");
      }

      return { job };
    },
    { ...options, session }
  );

  return jsonNoStore(payload, 200);
}
