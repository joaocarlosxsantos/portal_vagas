import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  computeBreakerOnFailure,
  type BreakerState,
} from "@/services/sync/breaker";
import type { ValidatedSyncDraft } from "@/services/sync/schemas";
import {
  SyncLeaseLostError,
  withSyncTransaction,
  type ClaimedSyncRunContext,
} from "./sync-runs-shared";

function buildReceiptHashes(input: {
  sourceId: string;
  runId: string;
  batchId: string;
  leaseVersion: number;
  drafts: readonly ValidatedSyncDraft[];
}): { nonceHash: string; payloadHash: string } {
  const nonceHash = createHash("sha256")
    .update(
      `radardev:ingest-nonce:${input.sourceId}:${input.runId}:${input.batchId}:${input.leaseVersion}:${randomUUID()}`,
      "utf8"
    )
    .digest("hex");
  const payloadHash = createHash("sha256")
    .update(
      JSON.stringify(
        input.drafts.map((d) => ({
          externalId: d.externalId,
          canonicalUrl: d.canonicalUrl,
          contentHash: d.contentHash,
        }))
      ),
      "utf8"
    )
    .digest("hex");

  return { nonceHash, payloadHash };
}

export async function commitFencedBatchResultInDb(
  syncPool: Pool,
  input: {
    claimed: ClaimedSyncRunContext;
    batchId: string;
    fetchedCount: number;
    rejectedCount: number;
    drafts: readonly ValidatedSyncDraft[];
    nextCursor: Record<string, unknown> | null;
    hasMore: boolean;
    scopeAuthoritative: boolean;
  }
): Promise<{
  insertedCount: number;
  updatedCount: number;
  deactivatedListings: number;
  deactivatedJobs: number;
  finalRunState: "queued" | "partial" | "succeeded";
}> {
  if (input.hasMore && !input.nextCursor) {
    throw new Error(
      "Contrato inválido em commitFencedBatchResultInDb: hasMore=true exige nextCursor."
    );
  }
  if (!input.hasMore && input.nextCursor !== null) {
    throw new Error(
      "Contrato inválido em commitFencedBatchResultInDb: hasMore=false exige nextCursor=null."
    );
  }

  return withSyncTransaction(syncPool, async (client) => {
    const fencedRes = await client.query<{
      id: string;
      ttl_seconds: number;
    }>(
      `SELECT id, ttl_seconds
       FROM app.job_sources
       WHERE id = $1::uuid
         AND lease_token = $2::uuid
         AND lease_version = $3::bigint
         AND lock_until > clock_timestamp()
       FOR UPDATE`,
      [
        input.claimed.sourceId,
        input.claimed.leaseToken,
        input.claimed.leaseVersion,
      ]
    );

    if (fencedRes.rowCount !== 1) {
      throw new SyncLeaseLostError();
    }

    const runStateRes = await client.query<{
      rejected_count: number;
    }>(
      `SELECT rejected_count
       FROM app.sync_runs
       WHERE id = $1::uuid
       FOR UPDATE`,
      [input.claimed.runId]
    );
    const dbPriorRejectedCount = Number(
      runStateRes.rows[0]?.rejected_count ?? 0
    );

    const ttlSeconds = fencedRes.rows[0]!.ttl_seconds;
    const { nonceHash, payloadHash } = buildReceiptHashes({
      sourceId: input.claimed.sourceId,
      runId: input.claimed.runId,
      batchId: input.batchId,
      leaseVersion: input.claimed.leaseVersion,
      drafts: input.drafts,
    });

    const receiptRes = await client.query<{ id: string }>(
      `INSERT INTO app.ingest_receipts (
         source_id,
         run_id,
         batch_id,
         nonce_hash,
         nonce_expires_at,
         retain_until,
         payload_hash,
         response_summary
       ) VALUES (
         $1::uuid,
         $2::uuid,
         $3,
         $4,
         clock_timestamp() + interval '1 hour',
         clock_timestamp() + interval '35 days',
         $5,
         $6::jsonb
       )
       ON CONFLICT (source_id, run_id, batch_id) DO NOTHING
       RETURNING id`,
      [
        input.claimed.sourceId,
        input.claimed.runId,
        input.batchId,
        nonceHash,
        payloadHash,
        JSON.stringify({
          fetchedCount: input.fetchedCount,
          validCount: input.drafts.length,
          rejectedCount: input.rejectedCount,
          hasMore: input.hasMore,
        }),
      ]
    );

    let insertedCount = 0;
    let updatedCount = 0;
    const closedCandidateJobIds: string[] = [];
    const runStartedIso = input.claimed.startedAt.toISOString();

    if (receiptRes.rowCount === 1) {
      for (const draft of input.drafts) {
        const jobRes = await client.query<{ id: string; inserted: boolean }>(
          `INSERT INTO app.jobs (
             primary_source_id,
             canonical_url,
             title,
             company,
             description_text,
             stack_tags,
             contract_type,
             work_mode,
             seniority,
             country,
             location,
             eligible_countries,
             salary_min,
             salary_max,
             currency,
             salary_period,
             published_at,
             expires_at,
             first_seen_at,
             last_seen_at,
             verified_at,
             is_active,
             content_hash,
             extraction_evidence
           ) VALUES (
             $1::uuid,
             $2,
             $3,
             $4,
             $5,
             $6::text[],
             $7::app.contract_type,
             $8::app.work_mode,
             $9::app.seniority_level,
             $10,
             $11,
             $12::text[],
             $13::numeric,
             $14::numeric,
             $15::char(3),
             $16::app.salary_period,
             $17::timestamptz,
             $18::timestamptz,
             clock_timestamp(),
             GREATEST(clock_timestamp(), $19::timestamptz + interval '1 microsecond'),
             clock_timestamp(),
             $20,
             $21,
             $22::jsonb
           )
           ON CONFLICT (canonical_url) DO UPDATE SET
             title = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.title
               ELSE app.jobs.title
             END,
             company = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.company
               ELSE app.jobs.company
             END,
             description_text = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.description_text
               ELSE app.jobs.description_text
             END,
             stack_tags = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.stack_tags
               ELSE app.jobs.stack_tags
             END,
             contract_type = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.contract_type
               ELSE app.jobs.contract_type
             END,
             work_mode = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.work_mode
               ELSE app.jobs.work_mode
             END,
             seniority = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.seniority
               ELSE app.jobs.seniority
             END,
             country = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.country
               ELSE app.jobs.country
             END,
             location = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.location
               ELSE app.jobs.location
             END,
             eligible_countries = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.eligible_countries
               ELSE app.jobs.eligible_countries
             END,
             salary_min = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_min
               ELSE app.jobs.salary_min
             END,
             salary_max = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_max
               ELSE app.jobs.salary_max
             END,
             currency = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.currency
               ELSE app.jobs.currency
             END,
             salary_period = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.salary_period
               ELSE app.jobs.salary_period
             END,
             published_at = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.published_at
               ELSE app.jobs.published_at
             END,
             expires_at = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.expires_at
               ELSE app.jobs.expires_at
             END,
             last_seen_at = EXCLUDED.last_seen_at,
             verified_at = clock_timestamp(),
             is_active = CASE
               WHEN EXCLUDED.is_active = true THEN true
               ELSE app.jobs.is_active
             END,
             content_hash = EXCLUDED.content_hash,
             extraction_evidence = CASE
               WHEN app.jobs.content_hash IS DISTINCT FROM EXCLUDED.content_hash THEN EXCLUDED.extraction_evidence
               ELSE app.jobs.extraction_evidence
             END
           RETURNING id, (xmax = 0) AS inserted`,
          [
            input.claimed.sourceId,
            draft.canonicalUrl,
            draft.title,
            draft.company,
            draft.descriptionText,
            draft.stackTags,
            draft.contractType,
            draft.workMode,
            draft.seniority,
            draft.country,
            draft.location,
            draft.eligibleCountries,
            draft.salaryMin,
            draft.salaryMax,
            draft.currency,
            draft.salaryPeriod,
            draft.publishedAt ? draft.publishedAt.toISOString() : null,
            draft.expiresAt ? draft.expiresAt.toISOString() : null,
            runStartedIso,
            !draft.isClosed &&
              (draft.expiresAt === null || draft.expiresAt.getTime() > Date.now()),
            draft.contentHash,
            JSON.stringify(draft.extractionEvidence),
          ]
        );

        const jobRow = jobRes.rows[0]!;
        if (jobRow.inserted) {
          insertedCount += 1;
        } else {
          updatedCount += 1;
        }

        const listingActive =
          !draft.isClosed &&
          (draft.expiresAt === null || draft.expiresAt.getTime() > Date.now());

        await client.query(
          `INSERT INTO app.job_source_listings (
             job_id,
             source_id,
             external_id,
             canonical_url,
             application_url,
             attribution_text,
             attribution_url,
             link_rel_policy,
             last_seen_at,
             missed_scans,
             active
           ) VALUES (
             $1::uuid,
             $2::uuid,
             $3,
             $4,
             $5,
             $6,
             $7,
             $8,
             GREATEST(clock_timestamp(), $9::timestamptz + interval '1 microsecond'),
             0,
             $10
           )
           ON CONFLICT (source_id, external_id) DO UPDATE SET
             job_id = EXCLUDED.job_id,
             canonical_url = EXCLUDED.canonical_url,
             application_url = EXCLUDED.application_url,
             attribution_text = EXCLUDED.attribution_text,
             attribution_url = EXCLUDED.attribution_url,
             link_rel_policy = EXCLUDED.link_rel_policy,
             last_seen_at = EXCLUDED.last_seen_at,
             missed_scans = 0,
             active = EXCLUDED.active`,
          [
            jobRow.id,
            input.claimed.sourceId,
            draft.externalId,
            draft.canonicalUrl,
            draft.applicationUrl,
            draft.attributionText,
            draft.attributionUrl,
            draft.linkRelPolicy,
            runStartedIso,
            listingActive,
          ]
        );

        if (!listingActive) {
          closedCandidateJobIds.push(jobRow.id);
        }
      }
    }

    if (input.hasMore && input.nextCursor) {
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'queued',
           cursor = $2::jsonb,
           next_attempt_at = NULL,
           fetched_count = fetched_count + $3::integer,
           inserted_count = inserted_count + $4::integer,
           updated_count = updated_count + $5::integer,
           rejected_count = rejected_count + $6::integer,
           error_code = NULL
         WHERE id = $1::uuid`,
        [
          input.claimed.runId,
          JSON.stringify(input.nextCursor),
          receiptRes.rowCount === 1 ? input.fetchedCount : 0,
          insertedCount,
          updatedCount,
          receiptRes.rowCount === 1 ? input.rejectedCount : 0,
        ]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        insertedCount,
        updatedCount,
        deactivatedListings: 0,
        deactivatedJobs: 0,
        finalRunState: "queued",
      };
    }

    const effectiveBatchFetched =
      receiptRes.rowCount === 1 ? input.fetchedCount : 0;
    const effectiveBatchRejected =
      receiptRes.rowCount === 1 ? input.rejectedCount : 0;
    const totalRejectedCount = dbPriorRejectedCount + effectiveBatchRejected;
    const isCleanComplete = totalRejectedCount === 0;
    const effectiveScopeAuthoritative =
      Boolean(input.scopeAuthoritative) && isCleanComplete;

    if (!isCleanComplete) {
      // Progresso parcial válido permanece persistido, mas rejeições na rodada bloqueiam
      // tombstone (`missed_scans`), `succeeded` e atualização de `last_success_at`/`next_refresh_at`.
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'partial',
           cursor = NULL,
           finished_at = clock_timestamp(),
           next_attempt_at = NULL,
           fetched_count = fetched_count + $2::integer,
           inserted_count = inserted_count + $3::integer,
           updated_count = updated_count + $4::integer,
           rejected_count = rejected_count + $5::integer,
           error_code = 'partial_rejected_items'
         WHERE id = $1::uuid`,
        [
          input.claimed.runId,
          effectiveBatchFetched,
          insertedCount,
          updatedCount,
          effectiveBatchRejected,
        ]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        insertedCount,
        updatedCount,
        deactivatedListings: 0,
        deactivatedJobs: 0,
        finalRunState: "partial",
      };
    }

    let deactivatedListings = 0;
    const tombstoneCandidateJobIds = new Set<string>(closedCandidateJobIds);

    if (effectiveScopeAuthoritative) {
      const missedRes = await client.query<{
        id: string;
        job_id: string;
        missed_scans: number;
      }>(
        `UPDATE app.job_source_listings
         SET
           missed_scans = missed_scans + 1,
           active = CASE WHEN missed_scans + 1 >= 2 THEN false ELSE active END
         WHERE source_id = $1::uuid
           AND active = true
           AND last_seen_at < $2::timestamptz
         RETURNING id, job_id, missed_scans`,
        [input.claimed.sourceId, runStartedIso]
      );

      for (const row of missedRes.rows) {
        if (row.missed_scans >= 2) {
          deactivatedListings += 1;
          tombstoneCandidateJobIds.add(row.job_id);
        }
      }
    }

    let deactivatedJobs = 0;
    if (tombstoneCandidateJobIds.size > 0) {
      const deactJobsRes = await client.query<{ id: string }>(
        `UPDATE app.jobs j
         SET is_active = false
         WHERE j.id = ANY($1::uuid[])
           AND j.is_active = true
           AND NOT EXISTS (
             SELECT 1
             FROM app.job_source_listings l
             WHERE l.job_id = j.id
               AND l.active = true
           )
         RETURNING j.id`,
        [Array.from(tombstoneCandidateJobIds)]
      );
      deactivatedJobs = deactJobsRes.rowCount ?? 0;
    }

    await client.query(
      `UPDATE app.sync_runs
       SET
         state = 'succeeded',
         cursor = NULL,
         finished_at = clock_timestamp(),
         next_attempt_at = NULL,
         fetched_count = fetched_count + $2::integer,
         inserted_count = inserted_count + $3::integer,
         updated_count = updated_count + $4::integer,
         rejected_count = rejected_count + $5::integer,
         error_code = NULL
       WHERE id = $1::uuid`,
      [
        input.claimed.runId,
        effectiveBatchFetched,
        insertedCount,
        updatedCount,
        effectiveBatchRejected,
      ]
    );

    await client.query(
      `UPDATE app.job_sources
       SET
         last_success_at = clock_timestamp(),
         next_refresh_at = clock_timestamp() + make_interval(secs => $2::integer),
         failure_count = 0,
         breaker_state = 'closed',
         breaker_until = NULL,
         lease_token = NULL,
         lock_until = NULL
       WHERE id = $1::uuid`,
      [input.claimed.sourceId, ttlSeconds]
    );

    return {
      insertedCount,
      updatedCount,
      deactivatedListings,
      deactivatedJobs,
      finalRunState: "succeeded",
    };
  });
}

export async function commitFencedBatchFailureInDb(
  syncPool: Pool,
  input:
    | {
        mode: "defer";
        claimed: ClaimedSyncRunContext;
        delaySeconds: number;
        errorCode: string;
      }
    | {
        mode: "fail_run";
        claimed: ClaimedSyncRunContext;
        openBreakerImmediately: boolean;
        errorCode: string;
      }
): Promise<{
  finalRunState: "queued" | "partial" | "failed";
  breakerState: BreakerState;
}> {
  return withSyncTransaction(syncPool, async (client) => {
    const fencedRes = await client.query<{
      id: string;
      breaker_state: BreakerState;
      failure_count: number;
    }>(
      `SELECT id, breaker_state, failure_count
       FROM app.job_sources
       WHERE id = $1::uuid
         AND lease_token = $2::uuid
         AND lease_version = $3::bigint
         AND lock_until > clock_timestamp()
       FOR UPDATE`,
      [
        input.claimed.sourceId,
        input.claimed.leaseToken,
        input.claimed.leaseVersion,
      ]
    );

    if (fencedRes.rowCount !== 1) {
      throw new SyncLeaseLostError();
    }

    const sourceRow = fencedRes.rows[0]!;

    if (input.mode === "defer") {
      await client.query(
        `UPDATE app.sync_runs
         SET
           state = 'queued',
           next_attempt_at = clock_timestamp() + make_interval(secs => $2::integer),
           error_code = $3
         WHERE id = $1::uuid`,
        [input.claimed.runId, input.delaySeconds, input.errorCode.slice(0, 64)]
      );

      await client.query(
        `UPDATE app.job_sources
         SET
           lease_token = NULL,
           lock_until = NULL
         WHERE id = $1::uuid`,
        [input.claimed.sourceId]
      );

      return {
        finalRunState: "queued",
        breakerState: sourceRow.breaker_state,
      };
    }

    const nextBreaker = computeBreakerOnFailure({
      currentState: sourceRow.breaker_state,
      currentFailureCount: sourceRow.failure_count,
      openImmediately: input.openBreakerImmediately,
    });

    const hasPartialProgress =
      input.claimed.insertedCount > 0 || input.claimed.updatedCount > 0;
    const finalRunState: "partial" | "failed" = hasPartialProgress
      ? "partial"
      : "failed";

    await client.query(
      `UPDATE app.sync_runs
       SET
         state = $2::app.sync_run_state,
         finished_at = clock_timestamp(),
         next_attempt_at = NULL,
         error_code = $3
       WHERE id = $1::uuid`,
      [input.claimed.runId, finalRunState, input.errorCode.slice(0, 64)]
    );

    await client.query(
      `UPDATE app.job_sources
       SET
         failure_count = $2::integer,
         breaker_state = $3::app.breaker_state,
         breaker_until = $4::timestamptz,
         lease_token = NULL,
         lock_until = NULL
       WHERE id = $1::uuid`,
      [
        input.claimed.sourceId,
        nextBreaker.failureCount,
        nextBreaker.breakerState,
        nextBreaker.breakerUntil ? nextBreaker.breakerUntil.toISOString() : null,
      ]
    );

    return {
      finalRunState,
      breakerState: nextBreaker.breakerState,
    };
  });
}
