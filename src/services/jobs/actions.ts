import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import {
  listUserJobActions,
  recordUserJobApplyClick,
  setUserJobSavedState,
  updateUserJobStatus,
} from "@/db/repositories/job-actions";
import { getDatabaseNow } from "@/db/repositories/sources";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import { requireSession, withAuthenticatedTransaction } from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import {
  computeCanonicalFilterHash,
  signCursorToken,
  verifyAndDecodeCursor,
  type CursorLastTuple,
} from "@/services/jobs/cursor";
import type {
  ApplyClickMutationResponseDto,
  SavedMutationResponseDto,
  StatusMutationResponseDto,
  UserJobActionsResponseDto,
} from "@/services/jobs/dto";
import {
  assertUuidParam,
  parseUserJobActionsQuery,
  patchJobStatusBodySchema,
  postApplyClickBodySchema,
  putSavedJobBodySchema,
} from "@/services/jobs/schemas";
import { enforceAuthenticatedUserRateLimit } from "@/services/security/rate-limit";

export interface JobActionsRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

export async function handleListUserJobActionsRequest(
  request: Request,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const url = new URL(request.url);

  const payload = await withAuthenticatedTransaction<UserJobActionsResponseDto>(
    request,
    async (tx, context) => {
      const filters = parseUserJobActionsQuery(url.searchParams);
      const filterHash = computeCanonicalFilterHash({
        kind: filters.kind,
        status: filters.status,
        q: filters.q,
      });

      let asOf: Date;
      let cursorLast: CursorLastTuple | null = null;

      if (filters.cursor) {
        const decoded = verifyAndDecodeCursor(
          filters.cursor,
          {
            endpoint: "me_job_actions",
            userId: context.userId,
            filterHash,
            sort: "actions_default",
          },
          { env: options.env }
        );
        asOf = new Date(decoded.asOf);
        cursorLast = decoded.last;
      } else {
        asOf = await getDatabaseNow(tx);
      }

      const result = await listUserJobActions(tx, {
        userId: context.userId,
        filters,
        asOf,
        cursorLast,
      });

      const nextCursor =
        result.hasMore && result.lastCursorTuple
          ? signCursorToken(
              {
                endpoint: "me_job_actions",
                userId: context.userId,
                filterHash,
                sort: "actions_default",
                asOf: asOf.toISOString(),
                last: result.lastCursorTuple,
              },
              { env: options.env }
            )
          : null;

      return {
        items: result.items,
        nextCursor,
        hasMore: result.hasMore,
        asOf: asOf.toISOString(),
      };
    },
    options
  );

  return jsonNoStore(payload, 200);
}

async function authorizeAndRateLimitMutation(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions
): Promise<{ userId: string; jobId: string }> {
  assertAllowedMutationOrigin(request, options.env);
  const session = await requireSession(request, options);
  assertRequestCsrf(request, {
    expectedSessionTokenHash: session.tokenHash,
    env: options.env,
  });
  await enforceAuthenticatedUserRateLimit({ userId: session.userId }, options);
  const jobId = assertUuidParam(rawJobId, "id");
  return { userId: session.userId, jobId };
}

export async function handlePutSavedJobRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { jobId } = await authorizeAndRateLimitMutation(
    request,
    rawJobId,
    options
  );
  const body = await parseJsonBody(request, putSavedJobBodySchema);

  const payload = await withAuthenticatedTransaction<SavedMutationResponseDto>(
    request,
    async (tx, context) => {
      const action = await setUserJobSavedState(tx, {
        userId: context.userId,
        jobId,
        saved: body.saved,
      });
      return { action };
    },
    options
  );

  return jsonNoStore(payload, 200);
}

export async function handlePostApplyClickRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { jobId } = await authorizeAndRateLimitMutation(
    request,
    rawJobId,
    options
  );
  await parseJsonBody(request, postApplyClickBodySchema);

  const payload = await withAuthenticatedTransaction<ApplyClickMutationResponseDto>(
    request,
    async (tx, context) => {
      const dbNow = await getDatabaseNow(tx);
      return recordUserJobApplyClick(tx, {
        userId: context.userId,
        jobId,
        referenceNow: dbNow,
      });
    },
    options
  );

  return jsonNoStore(payload, 200);
}

export async function handlePatchJobStatusRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { jobId } = await authorizeAndRateLimitMutation(
    request,
    rawJobId,
    options
  );
  const body = await parseJsonBody(request, patchJobStatusBodySchema);

  const payload = await withAuthenticatedTransaction<StatusMutationResponseDto>(
    request,
    async (tx, context) => {
      const action = await updateUserJobStatus(tx, {
        userId: context.userId,
        jobId,
        status: body.status,
      });
      return { action };
    },
    options
  );

  return jsonNoStore(payload, 200);
}
