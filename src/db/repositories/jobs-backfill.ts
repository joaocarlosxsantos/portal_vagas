import type { Client, PoolClient } from "pg";
import { normalizeHistoricalStackTags } from "@/services/jobs/stack-tags";

export const DEFAULT_BACKFILL_BATCH_SIZE = 100;
export const MAX_BACKFILL_BATCH_SIZE = 500;

export interface BackfillStackTagsOptions {
  batchSize?: number;
  maxBatches?: number;
  afterId?: string | null;
  dryRun?: boolean;
}

export interface BackfillStackTagsResult {
  scanned: number;
  updated: number;
  unchanged: number;
  batches: number;
  lastProcessedId: string | null;
  hasMore: boolean;
  dryRun: boolean;
}

interface JobStackRow {
  id: string;
  stack_tags: string[] | null;
}

function areTagArraysEqual(
  current: readonly string[] | null | undefined,
  next: readonly string[]
): boolean {
  if (!Array.isArray(current)) return next.length === 0;
  if (current.length !== next.length) return false;
  for (let i = 0; i < current.length; i += 1) {
    if (current[i] !== next[i]) return false;
  }
  return true;
}

function clampBatchSize(raw: number | undefined): number {
  if (raw === undefined) return DEFAULT_BACKFILL_BATCH_SIZE;
  if (!Number.isInteger(raw) || raw < 1 || raw > MAX_BACKFILL_BATCH_SIZE) {
    throw new RangeError(
      `batchSize deve ser um inteiro entre 1 e ${MAX_BACKFILL_BATCH_SIZE}.`
    );
  }
  return raw;
}

/**
 * Executa backfill idempotente e reiniciável de `app.jobs.stack_tags` em lotes ordenados por `id`.
 * Preserva tags desconhecidas ou não tecnológicas e deduplica colisões após canonicalização.
 */
export async function backfillHistoricalJobStackTags(
  client: Pick<Client | PoolClient, "query">,
  options: BackfillStackTagsOptions = {}
): Promise<BackfillStackTagsResult> {
  const batchSize = clampBatchSize(options.batchSize);
  const maxBatches = options.maxBatches;
  if (
    maxBatches !== undefined &&
    (!Number.isInteger(maxBatches) || maxBatches < 1)
  ) {
    throw new RangeError("maxBatches deve ser um inteiro >= 1.");
  }
  const dryRun = options.dryRun ?? false;

  let cursorId: string | null = options.afterId ?? null;
  let scanned = 0;
  let updated = 0;
  let unchanged = 0;
  let batches = 0;
  let hasMore = false;

  while (maxBatches === undefined || batches < maxBatches) {
    const selectRes = await client.query<JobStackRow>(
      `SELECT id::text AS id, stack_tags
       FROM app.jobs
       WHERE ($1::uuid IS NULL OR id > $1::uuid)
       ORDER BY id ASC
       LIMIT $2`,
      [cursorId, batchSize]
    );

    if (selectRes.rows.length === 0) {
      hasMore = false;
      break;
    }

    batches += 1;
    scanned += selectRes.rows.length;
    cursorId = selectRes.rows[selectRes.rows.length - 1]!.id;

    const changedRows: Array<{ id: string; stack_tags: string[] }> = [];
    for (const row of selectRes.rows) {
      const normalized = normalizeHistoricalStackTags(row.stack_tags);
      if (areTagArraysEqual(row.stack_tags, normalized)) {
        unchanged += 1;
      } else {
        changedRows.push({ id: row.id, stack_tags: normalized });
      }
    }

    if (changedRows.length > 0) {
      if (dryRun) {
        updated += changedRows.length;
      } else {
        await client.query("BEGIN");
        try {
          const updateRes = await client.query<{ id: string }>(
            `WITH payload AS (
               SELECT
                 x.id,
                 ARRAY(SELECT jsonb_array_elements_text(x.stack_tags)) AS stack_tags
               FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, stack_tags jsonb)
             )
             UPDATE app.jobs AS j
             SET stack_tags = p.stack_tags
             FROM payload AS p
             WHERE j.id = p.id
               AND j.stack_tags IS DISTINCT FROM p.stack_tags
             RETURNING j.id::text AS id`,
            [JSON.stringify(changedRows)]
          );
          await client.query("COMMIT");
          updated += updateRes.rowCount ?? changedRows.length;
        } catch (error) {
          await client.query("ROLLBACK").catch(() => undefined);
          throw error;
        }
      }
    }

    if (selectRes.rows.length < batchSize) {
      hasMore = false;
      break;
    }

    if (maxBatches !== undefined && batches >= maxBatches) {
      const probeRes = await client.query<{ has_next: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM app.jobs WHERE id > $1::uuid
         ) AS has_next`,
        [cursorId]
      );
      hasMore = Boolean(probeRes.rows[0]?.has_next);
      break;
    }
  }

  return {
    scanned,
    updated,
    unchanged,
    batches,
    lastProcessedId: cursorId,
    hasMore,
    dryRun,
  };
}
