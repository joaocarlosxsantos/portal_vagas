import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import {
  listEligibleStackFacets,
  searchCatalogJobs,
} from "@/db/repositories/jobs";
import { listSourceFreshnessWithDbNow } from "@/db/repositories/sources";
import { getAppEnv } from "@/lib/env";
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
import { enqueueStaleSourcesFromSearchBestEffort } from "@/services/sync/enqueue";
import { buildStackFacetsFromCounts } from "@/services/jobs/stack-tags";

export interface JobsRouteOptions {
  pool?: Pool;
  syncPool?: Pool;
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
  const cursorAsOfExact = decodedCursor ? decodedCursor.asOf : null;

  const syncEnabled = getAppEnv(env).SYNC_ENABLED;
  let staleEligibleSourceIds: string[] = [];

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

      const freshnessResult = await listSourceFreshnessWithDbNow(
        tx,
        cursorAsOfExact,
        { syncEnabled }
      );
      staleEligibleSourceIds = freshnessResult.staleEligibleSourceIds;
      const asOfExact = freshnessResult.asOfExact;

      const sourceFilterSet =
        filters.sources.length > 0 ? new Set(filters.sources) : null;
      const eligibleSourceIds = freshnessResult.rows
        .filter((s) => {
          if (sourceFilterSet && !sourceFilterSet.has(s.key)) {
            return false;
          }
          return s.enabled && s.withinStaleWindow;
        })
        .map((s) => s.sourceId);

      const searchResult = await searchCatalogJobs(tx, {
        userId: context.userId,
        filters,
        asOfExact,
        cursorLast: decodedCursor ? decodedCursor.last : null,
        eligibleSourceIds,
      });
      const stackFacets = decodedCursor
        ? undefined
        : buildStackFacetsFromCounts(
            await listEligibleStackFacets(tx, {
              asOfExact,
              eligibleSourceIds,
              userId: context.userId,
            })
          );

      const nextCursor =
        searchResult.hasMore && searchResult.lastCursorTuple
          ? signCursorToken(
              {
                endpoint: "jobs",
                userId: context.userId,
                filterHash,
                sort: filters.effectiveSort,
                asOf: asOfExact,
                last: searchResult.lastCursorTuple,
              },
              { env }
            )
          : null;

      return {
        items: searchResult.items,
        ...(stackFacets !== undefined ? { stackFacets } : {}),
        nextCursor,
        hasMore: searchResult.hasMore,
        asOf: asOfExact,
        sourceFreshness: freshnessResult.sourceFreshness,
      };
    },
    options
  );

  if (
    !decodedCursor &&
    syncEnabled &&
    staleEligibleSourceIds.length > 0 &&
    (options.syncPool || env.SYNC_DATABASE_URL)
  ) {
    await enqueueStaleSourcesFromSearchBestEffort({
      staleSourceIds: staleEligibleSourceIds,
      syncPool: options.syncPool,
      env,
      maxSources: 2,
    });
  }

  return jsonNoStore(payload, 200);
}
