import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import {
  buildEligibleListingLateralJoin,
  buildTextArraySql,
  escapeLikePattern,
  mapJobRowToDetailDto,
  mapJobRowToSummaryDto,
  toIsoOrNull,
  type JobCatalogDbRow,
} from "@/db/repositories/job-row-mapper";
import type { CursorLastTuple } from "@/services/jobs/cursor";
import type { JobDetailDto, JobSummaryDto } from "@/services/jobs/dto";
import {
  expandCanonicalTagToDbVariants,
  type NormalizedJobsSearchFilters,
} from "@/services/jobs/schemas";
import {
  TECHNOLOGY_ALIASES,
  TECHNOLOGY_TAG_VALUES,
} from "@/services/jobs/stack-tags";

const STALE_SOURCE_HIDE_DAYS = 7;

export interface SearchJobsRepoResult {
  rows: JobCatalogDbRow[];
  items: JobSummaryDto[];
  hasMore: boolean;
  lastCursorTuple: CursorLastTuple | null;
}

const STACK_TAG_SCHEMA_ALIASES: Readonly<Record<string, string>> = {
  "c#": "csharp",
  csharp: "csharp",
  "c-sharp": "csharp",
  ".net": "dotnet",
  dotnet: "dotnet",
  "dot-net": "dotnet",
  "node.js": "nodejs",
  nodejs: "nodejs",
  node: "nodejs",
  "next.js": "nextjs",
  nextjs: "nextjs",
  next: "nextjs",
  reactjs: "react",
  "react.js": "react",
  react: "react",
  ts: "typescript",
  typescript: "typescript",
  js: "javascript",
  javascript: "javascript",
  postgres: "postgresql",
  postgresql: "postgresql",
  sqlserver: "sqlserver",
  "sql-server": "sqlserver",
  "sql server": "sqlserver",
  golang: "go",
  go: "go",
  k8s: "kubernetes",
  kubernetes: "kubernetes",
  springboot: "spring",
  "spring boot": "spring",
  spring: "spring",
};

function buildCanonicalTechnologyTagSql(): SQL {
  const normalizedTag = sql`lower(btrim(tags.tag))`;
  const aliases = { ...STACK_TAG_SCHEMA_ALIASES, ...TECHNOLOGY_ALIASES };
  const aliasCases = Object.entries(aliases).map(
    ([alias, canonical]) => sql`WHEN ${normalizedTag} = ${alias} THEN ${canonical}`
  );

  return sql`CASE
    ${sql.join(aliasCases, sql` `)}
    WHEN ${normalizedTag} = ANY(${buildTextArraySql(TECHNOLOGY_TAG_VALUES)}) THEN ${normalizedTag}
    ELSE NULL
  END`;
}

export async function listEligibleStackFacets(
  tx: UserTransactionDb,
  input: { asOfExact: string; eligibleSourceIds: readonly string[]; userId: string }
): Promise<Array<{ value: string; count: string }>> {
  if (input.eligibleSourceIds.length === 0) return [];

  const canonicalTag = buildCanonicalTechnologyTagSql();
  const result = await tx.execute<{ value: string; count: string }>(sql`
    WITH eligible_tags AS MATERIALIZED (
      SELECT DISTINCT j.id AS job_id, ${canonicalTag} AS value
      FROM app.jobs j
      CROSS JOIN LATERAL unnest(j.stack_tags) AS tags(tag)
      WHERE j.is_active = true
        AND (j.expires_at IS NULL OR j.expires_at > ${input.asOfExact}::timestamptz)
        AND j.first_seen_at <= ${input.asOfExact}::timestamptz
        AND j.updated_at <= ${input.asOfExact}::timestamptz
        AND EXISTS (
          SELECT 1
          FROM app.job_source_listings ls
          WHERE ls.job_id = j.id
            AND ls.active = true
            AND ls.source_id = ANY(${buildUuidArraySql(input.eligibleSourceIds)})
        )
        AND NOT EXISTS (
          SELECT 1
          FROM app.user_job_actions uja
          WHERE uja.job_id = j.id
            AND uja.user_id = ${input.userId}::uuid
            AND uja.removed_at IS NULL
            AND uja.application_status NOT IN ('none'::app.application_status, 'opened'::app.application_status)
        )
    )
    SELECT value, count(*)::text AS count
    FROM eligible_tags
    WHERE value IS NOT NULL
    GROUP BY value
  `);
  return result.rows;
}

function buildUuidArraySql(ids: readonly string[]): SQL {
  return sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `
  )}]::uuid[]`;
}

function buildNewestKeysetCondition(publishedAt: string | null, id: string): SQL {
  if (publishedAt !== null) {
    return sql`(
      (j.published_at IS NOT NULL AND (
        j.published_at < ${publishedAt}::timestamptz
        OR (j.published_at = ${publishedAt}::timestamptz AND j.id < ${id}::uuid)
      ))
      OR j.published_at IS NULL
    )`;
  }

  return sql`(j.published_at IS NULL AND j.id < ${id}::uuid)`;
}

function buildSearchWhereConditions(input: {
  filters: NormalizedJobsSearchFilters;
  asOfExact: string;
  eligibleSourceIds?: readonly string[];
  tsQueryExpr: SQL | null;
  rankExpr: SQL | null;
  cursorLast: CursorLastTuple | null;
}): SQL[] {
  const {
    filters,
    asOfExact,
    eligibleSourceIds,
    tsQueryExpr,
    rankExpr,
    cursorLast,
  } = input;
  const conditions: SQL[] = [
    sql`j.is_active = true`,
    sql`(j.expires_at IS NULL OR j.expires_at > ${asOfExact}::timestamptz)`,
    sql`j.first_seen_at <= ${asOfExact}::timestamptz`,
    sql`j.updated_at <= ${asOfExact}::timestamptz`,
  ];

  // Active listing check via EXISTS prevents duplicate rows across multi-source listings
  // and hides jobs whose active sources stopped succeeding for >7 days.
  if (eligibleSourceIds !== undefined) {
    if (eligibleSourceIds.length === 0) {
      conditions.push(sql`false`);
    } else {
      conditions.push(sql`
        EXISTS (
          SELECT 1
          FROM app.job_source_listings ls
          WHERE ls.job_id = j.id
            AND ls.active = true
            AND ls.source_id = ANY(${buildUuidArraySql(eligibleSourceIds)})
        )
      `);
    }
  } else if (filters.sources.length > 0) {
    const sourceFilterList = sql.join(
      filters.sources.map((key) => sql`${key}`),
      sql`, `
    );
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM app.job_source_listings ls
        INNER JOIN app.job_sources ss ON ss.id = ls.source_id
        WHERE ls.job_id = j.id
          AND ls.active = true
          AND ss.key IN (${sourceFilterList})
          AND (ss.last_success_at IS NULL OR ss.last_success_at >= (${asOfExact}::timestamptz - make_interval(days => ${STALE_SOURCE_HIDE_DAYS})))
      )
    `);
  } else {
    conditions.push(sql`
      EXISTS (
        SELECT 1
        FROM app.job_source_listings ls
        INNER JOIN app.job_sources ss ON ss.id = ls.source_id
        WHERE ls.job_id = j.id
          AND ls.active = true
          AND (ss.last_success_at IS NULL OR ss.last_success_at >= (${asOfExact}::timestamptz - make_interval(days => ${STALE_SOURCE_HIDE_DAYS})))
      )
    `);
  }

  if (filters.stack.length > 0) {
    const allVariants = Array.from(
      new Set(filters.stack.flatMap((tag) => expandCanonicalTagToDbVariants(tag)))
    );
    conditions.push(sql`j.stack_tags && ${buildTextArraySql(allVariants)}`);
  }

  for (const aliasTag of filters.aliasTags) {
    const variants = expandCanonicalTagToDbVariants(aliasTag);
    conditions.push(sql`j.stack_tags && ${buildTextArraySql(variants)}`);
  }

  if (tsQueryExpr) {
    conditions.push(sql`j.search_document @@ ${tsQueryExpr}`);
  }

  if (filters.contracts.length > 0) {
    const list = sql.join(
      filters.contracts.map((c) => sql`${c}::app.contract_type`),
      sql`, `
    );
    conditions.push(sql`j.contract_type IN (${list})`);
  }

  if (filters.workModes.length > 0) {
    const list = sql.join(
      filters.workModes.map((w) => sql`${w}::app.work_mode`),
      sql`, `
    );
    conditions.push(sql`j.work_mode IN (${list})`);
  }

  if (filters.seniorities.length > 0) {
    const list = sql.join(
      filters.seniorities.map((s) => sql`${s}::app.seniority_level`),
      sql`, `
    );
    conditions.push(sql`j.seniority IN (${list})`);
  }

  if (filters.country !== null) {
    conditions.push(
      sql`(upper(j.country) = ${filters.country} OR ${filters.country} = ANY(j.eligible_countries))`
    );
  }

  if (filters.location !== null) {
    const pattern = `%${escapeLikePattern(filters.location)}%`;
    conditions.push(sql`j.location ILIKE ${pattern} ESCAPE '\\'`);
  }

  if (filters.hasSalary === true) {
    conditions.push(sql`(j.salary_min IS NOT NULL OR j.salary_max IS NOT NULL)`);
  } else if (filters.hasSalary === false) {
    conditions.push(sql`(j.salary_min IS NULL AND j.salary_max IS NULL)`);
  }

  if (filters.currency !== null) {
    conditions.push(sql`j.currency = ${filters.currency}`);
  }

  if (filters.salaryPeriod !== null) {
    conditions.push(
      sql`j.salary_period = ${filters.salaryPeriod}::app.salary_period`
    );
  }

  if (filters.salaryMin !== null || filters.salaryMax !== null) {
    conditions.push(sql`(j.salary_min IS NOT NULL OR j.salary_max IS NOT NULL)`);
    if (filters.salaryMin !== null) {
      conditions.push(
        sql`COALESCE(j.salary_max, j.salary_min) >= ${filters.salaryMin}::numeric(14,2)`
      );
    }
    if (filters.salaryMax !== null) {
      conditions.push(
        sql`COALESCE(j.salary_min, j.salary_max) <= ${filters.salaryMax}::numeric(14,2)`
      );
    }
  }

  if (filters.postedAfter !== null) {
    conditions.push(
      sql`(j.published_at IS NOT NULL AND j.published_at >= ${filters.postedAfter}::timestamptz)`
    );
  }

  conditions.push(
    sql`(uja_filter.application_status IS NULL OR uja_filter.application_status IN ('none'::app.application_status, 'opened'::app.application_status))`
  );

  if (cursorLast) {
    if (cursorLast.kind === "newest") {
      conditions.push(
        buildNewestKeysetCondition(cursorLast.publishedAt, cursorLast.id)
      );
    } else if (cursorLast.kind === "relevance" && rankExpr) {
      const rankLiteral = sql`${cursorLast.rank}::numeric(12,8)`;
      const tieClause = buildNewestKeysetCondition(
        cursorLast.publishedAt,
        cursorLast.id
      );
      conditions.push(
        sql`(${rankExpr} < ${rankLiteral} OR (${rankExpr} = ${rankLiteral} AND ${tieClause}))`
      );
    } else if (cursorLast.kind === "salary_desc") {
      const tieClause = buildNewestKeysetCondition(
        cursorLast.publishedAt,
        cursorLast.id
      );
      if (cursorLast.salaryMin !== null) {
        const salLiteral = sql`${cursorLast.salaryMin}::numeric(14,2)`;
        conditions.push(sql`(
          (j.salary_min IS NOT NULL AND (
            j.salary_min < ${salLiteral}
            OR (j.salary_min = ${salLiteral} AND ${tieClause})
          ))
          OR j.salary_min IS NULL
        )`);
      } else {
        conditions.push(sql`(j.salary_min IS NULL AND ${tieClause})`);
      }
    }
  }

  return conditions;
}

export async function searchCatalogJobs(
  tx: UserTransactionDb,
  input: {
    userId: string;
    filters: NormalizedJobsSearchFilters;
    asOfExact: string;
    cursorLast: CursorLastTuple | null;
    eligibleSourceIds?: readonly string[];
  }
): Promise<SearchJobsRepoResult> {
  const { userId, filters, asOfExact, cursorLast, eligibleSourceIds } = input;

  if (eligibleSourceIds && eligibleSourceIds.length === 0) {
    return {
      rows: [],
      items: [],
      hasMore: false,
      lastCursorTuple: null,
    };
  }

  const asOfDate = new Date(asOfExact);

  const tsQueryExpr = filters.textQuery
    ? sql`(websearch_to_tsquery('portuguese', ${filters.textQuery}) || websearch_to_tsquery('simple', ${filters.textQuery}))`
    : null;

  const rankExpr = tsQueryExpr
    ? sql`round(ts_rank(j.search_document, ${tsQueryExpr})::numeric, 8)::numeric(12,8)`
    : null;

  const conditions = buildSearchWhereConditions({
    filters,
    asOfExact,
    eligibleSourceIds,
    tsQueryExpr,
    rankExpr,
    cursorLast,
  });

  const whereSql = sql.join(conditions, sql` AND `);

  const hideAppliedJoinSql = sql`
    LEFT JOIN app.user_job_actions uja_filter
      ON uja_filter.job_id = j.id
      AND uja_filter.user_id = ${userId}::uuid
      AND uja_filter.removed_at IS NULL
  `;

  let innerOrderBySql: SQL;
  let outerOrderBySql: SQL;
  if (filters.effectiveSort === "relevance" && rankExpr) {
    innerOrderBySql = sql`ORDER BY relevance_rank DESC, j.published_at DESC NULLS LAST, j.id DESC`;
    outerOrderBySql = sql`ORDER BY r.relevance_rank DESC, r.published_at DESC NULLS LAST, r.id DESC`;
  } else if (filters.effectiveSort === "salary_desc") {
    innerOrderBySql = sql`ORDER BY j.salary_min DESC NULLS LAST, j.published_at DESC NULLS LAST, j.id DESC`;
    outerOrderBySql = sql`ORDER BY r.ranked_salary_min DESC NULLS LAST, r.published_at DESC NULLS LAST, r.id DESC`;
  } else {
    innerOrderBySql = sql`ORDER BY j.published_at DESC NULLS LAST, j.id DESC`;
    outerOrderBySql = sql`ORDER BY r.published_at DESC NULLS LAST, r.id DESC`;
  }

  const innerRankSelectSql = rankExpr
    ? sql`, ${rankExpr} AS relevance_rank`
    : sql`, NULL::numeric(12,8) AS relevance_rank`;

  const fetchLimit = filters.limit + 1;

  // Preserve full 6-digit microsecond UTC string on published_at_exact for lossless cursor keyset predicates.
  const result = await tx.execute<JobCatalogDbRow>(sql`
    WITH ranked_ids AS MATERIALIZED (
      SELECT
        j.id,
        j.published_at,
        j.salary_min AS ranked_salary_min
        ${innerRankSelectSql}
      FROM app.jobs j
      ${hideAppliedJoinSql}
      WHERE ${whereSql}
      ${innerOrderBySql}
      LIMIT ${fetchLimit}
    )
    SELECT
      j.id,
      j.title,
      j.company,
      j.stack_tags,
      j.contract_type,
      j.work_mode,
      j.seniority,
      j.location,
      j.country,
      j.eligible_countries,
      j.salary_min::text AS salary_min,
      j.salary_max::text AS salary_max,
      j.currency,
      j.salary_period,
      j.published_at,
      to_char(r.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS published_at_exact,
      j.expires_at,
      j.is_active,
      COALESCE(pl.source_id, ps.id) AS source_id,
      COALESCE(pl.source_key, ps.key) AS source_key,
      j.canonical_url AS job_canonical_url,
      pl.canonical_url AS listing_canonical_url,
      pl.application_url AS listing_application_url,
      pl.attribution_text AS listing_attribution_text,
      pl.attribution_url AS listing_attribution_url,
      pl.link_rel_policy AS listing_link_rel_policy,
      uja.saved_at AS action_saved_at,
      uja.apply_clicked_at AS action_apply_clicked_at,
      uja.application_status AS action_status,
      uja.status_updated_at AS action_status_updated_at,
      uja.archived_at AS action_archived_at,
      r.relevance_rank::text AS relevance_rank
    FROM ranked_ids r
    INNER JOIN app.jobs j ON j.id = r.id
    INNER JOIN app.job_sources ps ON ps.id = j.primary_source_id
    ${buildEligibleListingLateralJoin(eligibleSourceIds)}
    LEFT JOIN app.user_job_actions uja
      ON uja.job_id = j.id
      AND uja.user_id = ${userId}::uuid
      AND uja.removed_at IS NULL
    ${outerOrderBySql}
  `);

  const hasMore = result.rows.length > filters.limit;
  const pageRows = hasMore
    ? result.rows.slice(0, filters.limit)
    : result.rows;

  const items = pageRows.map(
    (row) => mapJobRowToSummaryDto(row, asOfDate).summary
  );

  let lastCursorTuple: CursorLastTuple | null = null;
  if (hasMore && pageRows.length > 0) {
    const lastRow = pageRows[pageRows.length - 1];
    const lastDto = items[items.length - 1];
    const exactPublishedAt = lastRow.published_at_exact ?? null;

    if (filters.effectiveSort === "relevance") {
      lastCursorTuple = {
        kind: "relevance",
        rank: lastRow.relevance_rank ?? "0.00000000",
        publishedAt: exactPublishedAt,
        id: lastDto.id,
      };
    } else if (filters.effectiveSort === "salary_desc") {
      lastCursorTuple = {
        kind: "salary_desc",
        salaryMin: lastRow.salary_min,
        publishedAt: exactPublishedAt,
        id: lastDto.id,
      };
    } else {
      lastCursorTuple = {
        kind: "newest",
        publishedAt: exactPublishedAt,
        id: lastDto.id,
      };
    }
  }

  return {
    rows: pageRows,
    items,
    hasMore,
    lastCursorTuple,
  };
}

export async function findCatalogJobDetailById(
  tx: UserTransactionDb,
  input: {
    userId: string;
    jobId: string;
  }
): Promise<JobDetailDto | null> {
  const result = await tx.execute<
    JobCatalogDbRow & { db_now: Date | string }
  >(sql`
    SELECT
      now()::timestamptz AS db_now,
      j.id,
      j.title,
      j.company,
      j.description_text,
      j.stack_tags,
      j.contract_type,
      j.work_mode,
      j.seniority,
      j.location,
      j.country,
      j.eligible_countries,
      j.salary_min::text AS salary_min,
      j.salary_max::text AS salary_max,
      j.currency,
      j.salary_period,
      j.published_at,
      j.expires_at,
      j.is_active,
      COALESCE(pl.source_id, ps.id) AS source_id,
      COALESCE(pl.source_key, ps.key) AS source_key,
      j.canonical_url AS job_canonical_url,
      pl.canonical_url AS listing_canonical_url,
      pl.application_url AS listing_application_url,
      pl.attribution_text AS listing_attribution_text,
      pl.attribution_url AS listing_attribution_url,
      pl.link_rel_policy AS listing_link_rel_policy,
      uja.saved_at AS action_saved_at,
      uja.apply_clicked_at AS action_apply_clicked_at,
      uja.application_status AS action_status,
      uja.status_updated_at AS action_status_updated_at,
      uja.archived_at AS action_archived_at
    FROM app.jobs j
    INNER JOIN app.job_sources ps ON ps.id = j.primary_source_id
    ${buildEligibleListingLateralJoin()}
    LEFT JOIN app.user_job_actions uja
      ON uja.job_id = j.id
      AND uja.user_id = ${input.userId}::uuid
      AND uja.removed_at IS NULL
    WHERE j.id = ${input.jobId}::uuid
    LIMIT 1
  `);

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const dbNowIso = toIsoOrNull(row.db_now);
  const referenceNow = dbNowIso ? new Date(dbNowIso) : new Date();
  return mapJobRowToDetailDto(row, referenceNow);
}
