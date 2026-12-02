import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import { searchCatalogJobs } from "@/db/repositories/jobs";
import { getDatabaseNow, listSourceFreshness } from "@/db/repositories/sources";
import { jsonNoStore } from "@/lib/http/json";
import { withAuthenticatedTransaction } from "@/services/auth/dal";
import {
  computeCanonicalFilterHash,
  signCursorToken,
  verifyAndDecodeCursor,
  type CursorLastTuple,
} from "@/services/jobs/cursor";
import type { JobSearchResponseDto } from "@/services/jobs/dto";
import { parseJobsSearchQuery } from "@/services/jobs/schemas";

export interface JobsRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function handleSearchJobsRequest(
  request: Request,
  options: JobsRouteOptions = {}
): Promise<NextResponse> {
  const url = new URL(request.url);

  const payload = await withAuthenticatedTransaction<JobSearchResponseDto>(
    request,
    async (tx, context) => {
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

      let asOf: Date;
      let cursorLast: CursorLastTuple | null = null;

      if (filters.cursor) {
        const decoded = verifyAndDecodeCursor(
          filters.cursor,
          {
            endpoint: "jobs",
            userId: context.userId,
            filterHash,
            sort: filters.effectiveSort,
          },
          { env: options.env }
        );
        asOf = new Date(decoded.asOf);
        cursorLast = decoded.last;
      } else {
        asOf = await getDatabaseNow(tx);
      }

      const [searchResult, sourceFreshness] = await Promise.all([
        searchCatalogJobs(tx, {
          userId: context.userId,
          filters,
          asOf,
          cursorLast,
        }),
        listSourceFreshness(tx, asOf),
      ]);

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
              { env: options.env }
            )
          : null;

      return {
        items: searchResult.items,
        nextCursor,
        hasMore: searchResult.hasMore,
        asOf: asOf.toISOString(),
        sourceFreshness,
      };
    },
    options
  );

  return jsonNoStore(payload, 200);
}
