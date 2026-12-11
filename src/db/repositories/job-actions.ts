import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type { ApplicationStatus } from "@/db/contracts";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import {
  buildEligibleListingLateralJoin,
  buildPrimaryListingLateralJoin,
  buildTextArraySql,
  computeEffectiveIsActive,
  mapActionStateRowToDto,
  mapJobRowToSummaryDto,
  toIsoOrNull,
  type ActionStateDbRow,
  type JobCatalogDbRow,
} from "@/db/repositories/job-row-mapper";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { CursorLastTuple } from "@/services/jobs/cursor";
import type {
  ApplyClickMutationResponseDto,
  JobSummaryDto,
  UserJobActionStateDto,
} from "@/services/jobs/dto";
import { buildValidatedExternalLink } from "@/services/jobs/external-links";
import {
  expandCanonicalTagToDbVariants,
  parseSearchTextWithAliases,
  type NormalizedUserJobActionsFilters,
} from "@/services/jobs/schemas";

interface ApplyTargetJobRow extends Record<string, unknown> {
  db_now: Date | string;
  id: string;
  is_active: boolean;
  expires_at: Date | string | null;
  job_canonical_url: string;
  listing_canonical_url: string | null;
  listing_application_url: string | null;
  listing_attribution_text: string | null;
  listing_attribution_url: string | null;
  listing_link_rel_policy: string | null;
}

export interface ListUserJobActionsRepoResult {
  items: JobSummaryDto[];
  hasMore: boolean;
  lastCursorTuple: CursorLastTuple | null;
  asOfExact: string;
}

export async function listUserJobActions(
  tx: UserTransactionDb,
  input: {
    userId: string;
    filters: NormalizedUserJobActionsFilters;
    cursorAsOfExact?: string | null;
    cursorLast: CursorLastTuple | null;
  }
): Promise<ListUserJobActionsRepoResult> {
  const { userId, filters, cursorAsOfExact, cursorLast } = input;

  const conditions: SQL[] = [
    sql`uja.user_id = ${userId}::uuid`,
    sql`uja.removed_at IS NULL`,
    sql`(uja.saved_at IS NOT NULL OR uja.apply_clicked_at IS NOT NULL OR uja.application_status <> 'none'::app.application_status)`,
  ];

  if (cursorAsOfExact) {
    conditions.push(
      sql`uja.updated_at <= ${cursorAsOfExact}::timestamptz`
    );
  } else {
    conditions.push(sql`uja.updated_at <= now()`);
  }

  if (filters.kind === "saved") {
    conditions.push(sql`uja.saved_at IS NOT NULL`);
  } else if (filters.kind === "opened") {
    conditions.push(
      sql`(uja.apply_clicked_at IS NOT NULL OR uja.application_status IN ('opened'::app.application_status, 'applied'::app.application_status, 'interview'::app.application_status, 'offer'::app.application_status, 'rejected'::app.application_status, 'withdrawn'::app.application_status))`
    );
  }

  if (filters.status !== null) {
    conditions.push(
      sql`uja.application_status = ${filters.status}::app.application_status`
    );
  }

  if (filters.q !== null) {
    const parsedQ = parseSearchTextWithAliases(filters.q);
    for (const aliasTag of parsedQ.aliasCanonicalTags) {
      const variants = expandCanonicalTagToDbVariants(aliasTag);
      conditions.push(sql`j.stack_tags && ${buildTextArraySql(variants)}`);
    }
    if (parsedQ.textQuery.length > 0) {
      const tsExpr = sql`(websearch_to_tsquery('portuguese', ${parsedQ.textQuery}) || websearch_to_tsquery('simple', ${parsedQ.textQuery}))`;
      conditions.push(sql`j.search_document @@ ${tsExpr}`);
    }
  }

  if (cursorLast && cursorLast.kind === "actions_default") {
    conditions.push(sql`(
      uja.status_updated_at < ${cursorLast.statusUpdatedAt}::timestamptz
      OR (
        uja.status_updated_at = ${cursorLast.statusUpdatedAt}::timestamptz
        AND uja.job_id < ${cursorLast.jobId}::uuid
      )
    )`);
  }

  const whereSql = sql.join(conditions, sql` AND `);
  const fetchLimit = filters.limit + 1;

  // Preserve full 6-digit microsecond precision for both asOf and action_status_updated_at_exact.
  const result = await tx.execute<
    JobCatalogDbRow & { db_now_exact: string }
  >(sql`
    WITH ts AS (
      SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS db_now_exact
    ),
    matched_actions AS (
      SELECT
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
        ps.id AS source_id,
        ps.key AS source_key,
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
        to_char(uja.status_updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS action_status_updated_at_exact,
        uja.archived_at AS action_archived_at
      FROM app.user_job_actions uja
      INNER JOIN app.jobs j ON j.id = uja.job_id
      INNER JOIN app.job_sources ps ON ps.id = j.primary_source_id
      ${buildPrimaryListingLateralJoin()}
      WHERE ${whereSql}
      ORDER BY uja.status_updated_at DESC, uja.job_id DESC
      LIMIT ${fetchLimit}
    )
    SELECT ts.db_now_exact, ma.*
    FROM ts
    LEFT JOIN matched_actions ma ON true
    ORDER BY ma.action_status_updated_at DESC NULLS LAST, ma.id DESC NULLS LAST
  `);

  const effectiveAsOfExact =
    cursorAsOfExact ?? result.rows[0]?.db_now_exact ?? new Date().toISOString();
  const effectiveAsOfDate = new Date(effectiveAsOfExact);

  const validRows = result.rows.filter((row) => Boolean(row.id));
  const hasMore = validRows.length > filters.limit;
  const pageRows = hasMore ? validRows.slice(0, filters.limit) : validRows;

  const items = pageRows.map(
    (row) => mapJobRowToSummaryDto(row, effectiveAsOfDate).summary
  );

  let lastCursorTuple: CursorLastTuple | null = null;
  if (hasMore && pageRows.length > 0) {
    const lastRow = pageRows[pageRows.length - 1];
    const lastStatusUpdatedAtExact =
      lastRow.action_status_updated_at_exact ?? new Date(0).toISOString();

    lastCursorTuple = {
      kind: "actions_default",
      statusUpdatedAt: lastStatusUpdatedAtExact,
      jobId: lastRow.id,
    };
  }

  return {
    items,
    hasMore,
    lastCursorTuple,
    asOfExact: effectiveAsOfExact,
  };
}

async function assertJobExists(
  tx: UserTransactionDb,
  jobId: string
): Promise<void> {
  const existing = await tx.execute<{ id: string }>(sql`
    SELECT id FROM app.jobs WHERE id = ${jobId}::uuid LIMIT 1
  `);
  if (!existing.rows[0]) {
    throw new NotFoundError("Vaga não encontrada.");
  }
}

export async function setUserJobSavedState(
  tx: UserTransactionDb,
  input: {
    userId: string;
    jobId: string;
    saved: boolean;
  }
): Promise<UserJobActionStateDto> {
  await assertJobExists(tx, input.jobId);

  const result = input.saved
    ? await tx.execute<ActionStateDbRow>(sql`
        INSERT INTO app.user_job_actions (
          user_id,
          job_id,
          saved_at,
          application_status,
          status_updated_at
        )
        VALUES (
          ${input.userId}::uuid,
          ${input.jobId}::uuid,
          now(),
          'none'::app.application_status,
          now()
        )
        ON CONFLICT (user_id, job_id) DO UPDATE
        SET
          saved_at = CASE
            WHEN app.user_job_actions.removed_at IS NOT NULL THEN now()
            ELSE COALESCE(app.user_job_actions.saved_at, now())
          END,
          application_status = CASE
            WHEN app.user_job_actions.removed_at IS NOT NULL THEN 'none'::app.application_status
            ELSE app.user_job_actions.application_status
          END,
          apply_clicked_at = CASE
            WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
            ELSE app.user_job_actions.apply_clicked_at
          END,
          archived_at = CASE
            WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
            ELSE app.user_job_actions.archived_at
          END,
          removed_at = NULL,
          status_updated_at = CASE
            WHEN app.user_job_actions.saved_at IS NULL
              OR app.user_job_actions.removed_at IS NOT NULL
            THEN now()
            ELSE app.user_job_actions.status_updated_at
          END
        WHERE app.user_job_actions.user_id = ${input.userId}::uuid
        RETURNING
          job_id,
          saved_at,
          apply_clicked_at,
          application_status,
          status_updated_at,
          archived_at
      `)
    : await tx.execute<ActionStateDbRow>(sql`
        INSERT INTO app.user_job_actions (
          user_id,
          job_id,
          saved_at,
          application_status,
          status_updated_at
        )
        VALUES (
          ${input.userId}::uuid,
          ${input.jobId}::uuid,
          NULL,
          'none'::app.application_status,
          now()
        )
        ON CONFLICT (user_id, job_id) DO UPDATE
        SET
          saved_at = NULL,
          status_updated_at = CASE
            WHEN app.user_job_actions.saved_at IS NOT NULL THEN now()
            ELSE app.user_job_actions.status_updated_at
          END
        WHERE app.user_job_actions.user_id = ${input.userId}::uuid
        RETURNING
          job_id,
          saved_at,
          apply_clicked_at,
          application_status,
          status_updated_at,
          archived_at
      `);

  const row = result.rows[0];
  if (!row) {
    throw new NotFoundError("Ação da vaga não encontrada.");
  }

  return mapActionStateRowToDto(row);
}

export async function recordUserJobApplyClick(
  tx: UserTransactionDb,
  input: {
    userId: string;
    jobId: string;
  }
): Promise<ApplyClickMutationResponseDto> {
  const jobResult = await tx.execute<ApplyTargetJobRow>(sql`
    SELECT
      now()::timestamptz AS db_now,
      j.id,
      j.is_active,
      j.expires_at,
      j.canonical_url AS job_canonical_url,
      pl.canonical_url AS listing_canonical_url,
      pl.application_url AS listing_application_url,
      pl.attribution_text AS listing_attribution_text,
      pl.attribution_url AS listing_attribution_url,
      pl.link_rel_policy AS listing_link_rel_policy
    FROM app.jobs j
    ${buildEligibleListingLateralJoin()}
    WHERE j.id = ${input.jobId}::uuid
    LIMIT 1
  `);

  const jobRow = jobResult.rows[0];
  if (!jobRow) {
    throw new NotFoundError("Vaga não encontrada.");
  }

  const dbNowIso = toIsoOrNull(jobRow.db_now);
  const referenceNow = dbNowIso ? new Date(dbNowIso) : new Date();

  const effectiveIsActive = computeEffectiveIsActive(
    Boolean(jobRow.is_active),
    toIsoOrNull(jobRow.expires_at),
    referenceNow
  );
  if (!effectiveIsActive) {
    throw new ConflictError(
      "Esta vaga foi encerrada ou expirou e não aceita novas aberturas de candidatura."
    );
  }

  // Prefer server-curated listing application URL; validate BEFORE mutating DB.
  const validatedLink = buildValidatedExternalLink({
    applicationUrl: jobRow.listing_application_url,
    canonicalUrl: jobRow.listing_canonical_url ?? jobRow.job_canonical_url,
    attributionText: jobRow.listing_attribution_text,
    attributionUrl: jobRow.listing_attribution_url,
    linkRelPolicy: jobRow.listing_link_rel_policy,
  });

  if (!validatedLink) {
    throw new ConflictError(
      "A URL externa desta vaga falhou na validação de segurança e não pode ser aberta."
    );
  }

  const actionResult = await tx.execute<ActionStateDbRow>(sql`
    INSERT INTO app.user_job_actions (
      user_id,
      job_id,
      apply_clicked_at,
      application_status,
      status_updated_at
    )
    VALUES (
      ${input.userId}::uuid,
      ${input.jobId}::uuid,
      now(),
      'opened'::app.application_status,
      now()
    )
    ON CONFLICT (user_id, job_id) DO UPDATE
    SET
      apply_clicked_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN now()
        ELSE COALESCE(app.user_job_actions.apply_clicked_at, now())
      END,
      application_status = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN 'opened'::app.application_status
        WHEN app.user_job_actions.application_status = 'none'::app.application_status THEN 'opened'::app.application_status
        ELSE app.user_job_actions.application_status
      END,
      saved_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
        ELSE app.user_job_actions.saved_at
      END,
      archived_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
        ELSE app.user_job_actions.archived_at
      END,
      removed_at = NULL,
      status_updated_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL
          OR app.user_job_actions.application_status = 'none'::app.application_status
          OR app.user_job_actions.apply_clicked_at IS NULL
        THEN now()
        ELSE app.user_job_actions.status_updated_at
      END
    WHERE app.user_job_actions.user_id = ${input.userId}::uuid
    RETURNING
      job_id,
      saved_at,
      apply_clicked_at,
      application_status,
      status_updated_at,
      archived_at
  `);

  const actionRow = actionResult.rows[0];
  if (!actionRow) {
    throw new NotFoundError("Não foi possível registrar a abertura da vaga.");
  }

  const externalHost = new URL(validatedLink.url).hostname;

  return {
    action: mapActionStateRowToDto(actionRow),
    externalUrl: validatedLink.url,
    externalHost,
    applicationSubmitted: false,
  };
}

export async function updateUserJobStatus(
  tx: UserTransactionDb,
  input: {
    userId: string;
    jobId: string;
    status: ApplicationStatus;
  }
): Promise<UserJobActionStateDto> {
  await assertJobExists(tx, input.jobId);

  const result = await tx.execute<ActionStateDbRow>(sql`
    INSERT INTO app.user_job_actions (
      user_id,
      job_id,
      application_status,
      status_updated_at,
      archived_at
    )
    VALUES (
      ${input.userId}::uuid,
      ${input.jobId}::uuid,
      ${input.status}::app.application_status,
      now(),
      CASE
        WHEN ${input.status}::app.application_status = 'archived'::app.application_status THEN now()
        ELSE NULL
      END
    )
    ON CONFLICT (user_id, job_id) DO UPDATE
    SET
      application_status = ${input.status}::app.application_status,
      status_updated_at = now(),
      archived_at = CASE
        WHEN ${input.status}::app.application_status = 'archived'::app.application_status THEN now()
        ELSE NULL
      END,
      saved_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
        ELSE app.user_job_actions.saved_at
      END,
      apply_clicked_at = CASE
        WHEN app.user_job_actions.removed_at IS NOT NULL THEN NULL
        ELSE app.user_job_actions.apply_clicked_at
      END,
      removed_at = NULL
    WHERE app.user_job_actions.user_id = ${input.userId}::uuid
    RETURNING
      job_id,
      saved_at,
      apply_clicked_at,
      application_status,
      status_updated_at,
      archived_at
  `);

  const row = result.rows[0];
  if (!row) {
    throw new NotFoundError("Ação da vaga não encontrada.");
  }

  return mapActionStateRowToDto(row);
}
