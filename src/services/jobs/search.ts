import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import { searchCatalogJobs } from "@/db/repositories/jobs";
import { listSourceFreshnessWithDbNow } from "@/db/repositories/sources";
import { UnauthorizedError } from "@/lib/errors";
import { jsonNoStore } from "@/lib/http/json";
import { withAuthenticatedTransaction } from "@/services/auth/dal";
import { inspectSessionCookie } from "@/services/auth/session";
import {
  assertCursorBinding,
  computeCanonicalFilterHash,
  preVerifyCursorToken,
  signCursorToken,
  type CursorPayload,
} from "@/services/jobs/cursor";
import type { JobSearchResponseDto } from "@/services/jobs/dto";
import { parseJobsSearchQuery } from "@/services/jobs/schemas";

const STALE_SOURCE_HIDE_DAYS = 7;

export interface JobsRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function handleSearchJobsRequest(
  request: Request,
  options: JobsRouteOptions = {}
): Promise<NextResponse> {
  const env = options.env ?? process.env;
  const cookieLookup = inspectSessionCookie(request, env);
  if (cookieLookup.status !== "present") {
    throw new UnauthorizedError("Autenticação necessária ou sessão inválida.");
  }

  const url = new URL(request.url);
  const filters = parseJobsSearchQuery(url.searchParams);
  const filterHash = computeCanonicalFilterHash({
    q: filters.q,
    stack: filters.stack,
    contracts: filters.contracts,
    workModes: filters.workModes,
    seniorities: filters.seniorities,
    sources: filters.sources,
    country: filters.country,
    location: filters.location,
    salaryMin: filters.salaryMin,
    salaryMax: filters.salaryMax,
    currency: filters.currency,
    salaryPeriod: filters.salaryPeriod,
    hasSalary: filters.hasSalary,
    postedAfter: filters.postedAfter,
    hideApplied: filters.hideApplied,
    sort: filters.effectiveSort,
  });

  // Validate HMAC, schema and expiration BEFORE checking out a DB connection.
  const decodedCursor: CursorPayload | null = filters.cursor
    ? preVerifyCursorToken(filters.cursor, { env })
    : null;
  const cursorAsOf = decodedCursor ? new Date(decodedCursor.asOf) : null;

  const payload = await withAuthenticatedTransaction<JobSearchResponseDto>(
    request,
    async (tx, context) => {
      if (decodedCursor) {
        assertCursorBinding(decodedCursor, {
          endpoint: "jobs",
          userId: context.userId,
          filterHash,
          sort: filters.effectiveSort,
        });
      }

      const freshnessResult = await listSourceFreshnessWithDbNow(tx, cursorAsOf);
      const asOf = freshnessResult.asOf;
      const staleCutoffMs =
        asOf.getTime() - STALE_SOURCE_HIDE_DAYS * 24 * 60 * 60 * 1000;

      const sourceFilterSet =
        filters.sources.length > 0 ? new Set(filters.sources) : null;
      const eligibleSourceIds = freshnessResult.rows
        .filter((s) => {
          if (sourceFilterSet && !sourceFilterSet.has(s.key)) {
            return false;
          }
          return (
            s.lastSuccessAt === null || s.lastSuccessAt.getTime() >= staleCutoffMs
          );
        })
        .map((s) => s.sourceId);

      const searchResult = await searchCatalogJobs(tx, {
        userId: context.userId,
        filters,
        asOf,
        cursorLast: decodedCursor ? decodedCursor.last : null,
        eligibleSourceIds,
      });

      const nextCursor =
        searchResult.hasMore && searchResult.lastCursorTuple
          ? signCursorToken(
              {
                endpoint: "jobs",
                userId: context.userId,
                filterHash,
                sort: filters.effectiveSort,
                asOf: asOf.toISOString(),
                last: searchResult.lastCursorTuple,
              },
              { env }
            )
          : null;

      return {
        items: searchResult.items,
        nextCursor,
        hasMore: searchResult.hasMore,
        asOf: asOf.toISOString(),
        sourceFreshness: freshnessResult.sourceFreshness,
      };
    },
    options
  );

  return jsonNoStore(payload, 200);
}
