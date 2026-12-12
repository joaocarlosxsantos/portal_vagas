import "server-only";
import type { NextResponse } from "next/server";
import type { Pool } from "pg";
import type { VerifiedSessionContext } from "@/db/contracts";
import {
  listUserJobActions,
  recordUserJobApplyClick,
  setUserJobSavedState,
  updateUserJobStatus,
} from "@/db/repositories/job-actions";
import { UnauthorizedError } from "@/lib/errors";
import { jsonNoStore, parseJsonBody } from "@/lib/http/json";
import { assertRequestCsrf } from "@/services/auth/csrf";
import {
  requireSession,
  withAuthenticatedTransaction,
  withExternalUserTransaction,
} from "@/services/auth/dal";
import { assertAllowedMutationOrigin } from "@/services/auth/origin";
import { inspectSessionCookie } from "@/services/auth/session";
import type { ApplicationStatus } from "@/db/contracts";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import {
  assertCursorBinding,
  computeCanonicalFilterHash,
  preVerifyCursorToken,
  signCursorToken,
  type CursorPayload,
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
  type NormalizedUserJobActionsFilters,
} from "@/services/jobs/schemas";
import {
  enforceAuthenticatedUserRateLimit,
  enforceAuthenticatedUserReadRateLimit,
} from "@/services/security/rate-limit";

export interface JobActionsRouteOptions {
  pool?: Pool;
  env?: NodeJS.ProcessEnv;
}

async function runListUserJobActionsInTx(
  tx: UserTransactionDb,
  input: {
    userId: string;
    filters: NormalizedUserJobActionsFilters;
    filterHash: string;
    decodedCursor: CursorPayload | null;
    env: NodeJS.ProcessEnv;
  }
): Promise<UserJobActionsResponseDto> {
  const { userId, filters, filterHash, decodedCursor, env } = input;
  const cursorAsOfExact = decodedCursor ? decodedCursor.asOf : null;

  if (decodedCursor) {
    assertCursorBinding(decodedCursor, {
      endpoint: "me_job_actions",
      userId,
      filterHash,
      sort: "actions_default",
    });
  }

  const result = await listUserJobActions(tx, {
    userId,
    filters,
    cursorAsOfExact,
    cursorLast: decodedCursor ? decodedCursor.last : null,
  });

  const nextCursor =
    result.hasMore && result.lastCursorTuple
      ? signCursorToken(
          {
            endpoint: "me_job_actions",
            userId,
            filterHash,
            sort: "actions_default",
            asOf: result.asOfExact,
            last: result.lastCursorTuple,
          },
          { env }
        )
      : null;

  return {
    items: result.items,
    nextCursor,
    hasMore: result.hasMore,
    asOf: result.asOfExact,
  };
}

export async function listUserJobActionsForUser(
  userId: string,
  filters: NormalizedUserJobActionsFilters,
  options: JobActionsRouteOptions = {}
): Promise<UserJobActionsResponseDto> {
  const env = options.env ?? process.env;
  await enforceAuthenticatedUserRateLimit({ userId }, options);

  const filterHash = computeCanonicalFilterHash({
    kind: filters.kind,
    status: filters.status,
    q: filters.q,
  });

  const decodedCursor: CursorPayload | null = filters.cursor
    ? preVerifyCursorToken(filters.cursor, { env })
    : null;

  return withExternalUserTransaction<UserJobActionsResponseDto>(
    userId,
    (tx) =>
      runListUserJobActionsInTx(tx, {
        userId,
        filters,
        filterHash,
        decodedCursor,
        env,
      }),
    options
  );
}

export async function updateUserJobStatusForUser(
  userId: string,
  rawJobId: string,
  status: ApplicationStatus,
  options: JobActionsRouteOptions = {}
): Promise<StatusMutationResponseDto> {
  await enforceAuthenticatedUserRateLimit({ userId }, options);
  const jobId = assertUuidParam(rawJobId, "id");

  return withExternalUserTransaction<StatusMutationResponseDto>(
    userId,
    async (tx) => {
      const action = await updateUserJobStatus(tx, {
        userId,
        jobId,
        status,
      });
      return { action };
    },
    options
  );
}

export async function handleListUserJobActionsRequest(
  request: Request,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const env = options.env ?? process.env;
  const cookieLookup = inspectSessionCookie(request, env);
  if (cookieLookup.status !== "present") {
    throw new UnauthorizedError("Autenticação necessária ou sessão inválida.");
  }

  const url = new URL(request.url);
  const filters = parseUserJobActionsQuery(url.searchParams);
  const filterHash = computeCanonicalFilterHash({
    kind: filters.kind,
    status: filters.status,
    q: filters.q,
  });

  const decodedCursor: CursorPayload | null = filters.cursor
    ? preVerifyCursorToken(filters.cursor, { env })
    : null;

  const session = await requireSession(request, options);
  await enforceAuthenticatedUserReadRateLimit({ userId: session.userId }, options);

  const payload = await withAuthenticatedTransaction<UserJobActionsResponseDto>(
    request,
    (tx, context) =>
      runListUserJobActionsInTx(tx, {
        userId: context.userId,
        filters,
        filterHash,
        decodedCursor,
        env,
      }),
    { ...options, session }
  );

  return jsonNoStore(payload, 200);
}

async function authorizeAndRateLimitMutation(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions
): Promise<{ session: VerifiedSessionContext; jobId: string }> {
  assertAllowedMutationOrigin(request, options.env);
  const session = await requireSession(request, options);
  assertRequestCsrf(request, {
    expectedSessionTokenHash: session.tokenHash,
    env: options.env,
  });
  await enforceAuthenticatedUserRateLimit({ userId: session.userId }, options);
  const jobId = assertUuidParam(rawJobId, "id");
  return { session, jobId };
}

export async function handlePutSavedJobRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { session, jobId } = await authorizeAndRateLimitMutation(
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
    { ...options, session }
  );

  return jsonNoStore(payload, 200);
}

export async function handlePostApplyClickRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { session, jobId } = await authorizeAndRateLimitMutation(
    request,
    rawJobId,
    options
  );
  await parseJsonBody(request, postApplyClickBodySchema);

  const payload = await withAuthenticatedTransaction<ApplyClickMutationResponseDto>(
    request,
    async (tx, context) =>
      recordUserJobApplyClick(tx, {
        userId: context.userId,
        jobId,
      }),
    { ...options, session }
  );

  return jsonNoStore(payload, 200);
}

export async function handlePatchJobStatusRequest(
  request: Request,
  rawJobId: string,
  options: JobActionsRouteOptions = {}
): Promise<NextResponse> {
  const { session, jobId } = await authorizeAndRateLimitMutation(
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
    { ...options, session }
  );

  return jsonNoStore(payload, 200);
}
