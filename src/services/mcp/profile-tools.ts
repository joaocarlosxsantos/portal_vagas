import "server-only";

import type { Pool } from "pg";
import {
  createDocument,
  getDocumentGenerationContext,
} from "@/db/repositories/documents";
import { findCatalogJobDetailById } from "@/db/repositories/jobs";
import { getProfileByUserId } from "@/db/repositories/profiles";
import { NotFoundError } from "@/lib/errors";
import { withExternalUserTransaction } from "@/services/auth/dal";
import { truncateTitle } from "@/services/documents/matching";
import {
  DOCUMENT_LIMITS,
  type DocumentDto,
  type DocumentKind,
} from "@/services/documents/schemas";
import { assertUuidParam } from "@/services/jobs/schemas";
import {
  matchJobToProfile,
  type JobProfileMatchResult,
} from "@/services/match/engine";
import { assertDraftMatchesProfileFacts } from "@/services/mcp/draft-validation";
import type { ProfileDto } from "@/services/profile/schemas";
import { enforceAuthenticatedUserRateLimit } from "@/services/security/rate-limit";

export interface McpProfileToolsOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function getProfileForExternalUser(
  userId: string,
  options: McpProfileToolsOptions = {}
): Promise<{ profile: ProfileDto }> {
  await enforceAuthenticatedUserRateLimit({ userId }, options);

  return withExternalUserTransaction(
    userId,
    async (tx) => {
      const profile = await getProfileByUserId(tx, userId);
      return { profile };
    },
    options
  );
}

export async function scoreJobForExternalUser(
  userId: string,
  rawJobId: string,
  options: McpProfileToolsOptions = {}
): Promise<{ jobId: string; match: JobProfileMatchResult }> {
  await enforceAuthenticatedUserRateLimit({ userId }, options);
  const jobId = assertUuidParam(rawJobId, "jobId");

  return withExternalUserTransaction(
    userId,
    async (tx) => {
      const [job, profile] = await Promise.all([
        findCatalogJobDetailById(tx, { userId, jobId }),
        getProfileByUserId(tx, userId),
      ]);

      if (!job) {
        throw new NotFoundError("Vaga não encontrada.");
      }

      const match = matchJobToProfile(profile, job);
      return { jobId: job.id, match };
    },
    options
  );
}

function buildDraftTitle(
  kind: DocumentKind,
  customTitle: string | undefined,
  job: { title: string; company?: string | null } | null
): string {
  if (customTitle && customTitle.trim().length > 0) {
    return truncateTitle(customTitle.trim(), DOCUMENT_LIMITS.titleMax);
  }

  const prefix =
    kind === "resume" ? "Currículo" : "Carta de apresentação";

  if (job) {
    const suffix = job.company ? ` (${job.company})` : "";
    return truncateTitle(`${prefix} — ${job.title}${suffix}`, DOCUMENT_LIMITS.titleMax);
  }

  return `${prefix} — Rascunho`;
}

export interface SaveDraftInput {
  jobId: string | null;
  kind: DocumentKind;
  content: string;
  title?: string;
}

export async function saveDraftForExternalUser(
  userId: string,
  input: SaveDraftInput,
  options: McpProfileToolsOptions = {}
): Promise<{ document: DocumentDto }> {
  await enforceAuthenticatedUserRateLimit({ userId }, options);
  const jobId = input.jobId ? assertUuidParam(input.jobId, "jobId") : null;

  return withExternalUserTransaction(
    userId,
    async (tx) => {
      const [profile, genCtx] = await Promise.all([
        getProfileByUserId(tx, userId),
        getDocumentGenerationContext(tx, userId, jobId),
      ]);

      if (jobId && !genCtx.jobFound) {
        throw new NotFoundError("Vaga não encontrada.");
      }

      assertDraftMatchesProfileFacts(profile, input.content, genCtx.job);

      const title = buildDraftTitle(input.kind, input.title, genCtx.job);
      const document = await createDocument(tx, userId, {
        jobId,
        kind: input.kind,
        title,
        content: input.content,
      });

      return { document };
    },
    options
  );
}
