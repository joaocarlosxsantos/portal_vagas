import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import { findCatalogJobDetailById } from "@/db/repositories/jobs";
import { getDatabaseNow } from "@/db/repositories/sources";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { jsonNoStore } from "@/lib/http/json";
import { withAuthenticatedTransaction } from "@/services/auth/dal";
import type { JobDetailResponseDto } from "@/services/jobs/dto";
import { assertUuidParam } from "@/services/jobs/schemas";

export interface JobDetailRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function handleGetJobDetailRequest(
  request: Request,
  rawJobId: string,
  options: JobDetailRouteOptions = {}
): Promise<NextResponse> {
  const url = new URL(request.url);

  const payload = await withAuthenticatedTransaction<JobDetailResponseDto>(
    request,
    async (tx, context) => {
      if (Array.from(url.searchParams.keys()).length > 0) {
        throw new ValidationError("Parâmetros de consulta não são suportados neste endpoint.");
      }

      const jobId = assertUuidParam(rawJobId, "id");
      const asOf = await getDatabaseNow(tx);
      const job = await findCatalogJobDetailById(tx, {
        userId: context.userId,
        jobId,
        asOf,
      });

      if (!job) {
        throw new NotFoundError("Vaga não encontrada.");
      }

      return { job };
    },
    options
  );

  return jsonNoStore(payload, 200);
}
