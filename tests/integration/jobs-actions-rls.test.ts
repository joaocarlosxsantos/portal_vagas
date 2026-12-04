import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Client, Pool } from "pg";
import { closeDbPools } from "@/db/client";
import { assertSafeTestTarget } from "@/db/guard";
import { withUserTransaction } from "@/db/with-user-transaction";
import { withAuthRoute } from "@/lib/http/error-response";
import { handleLoginRequest } from "@/services/auth/login";
import { handleRegisterRequest } from "@/services/auth/register";
import { handleGetCsrfRequest } from "@/services/auth/session";
import {
  handleListUserJobActionsRequest,
  handlePatchJobStatusRequest,
  handlePostApplyClickRequest,
  handlePutSavedJobRequest,
} from "@/services/jobs/actions";
import type {
  ApplyClickMutationResponseDto,
  SavedMutationResponseDto,
  StatusMutationResponseDto,
  UserJobActionsResponseDto,
} from "@/services/jobs/dto";

let appPool: Pool;
let migratorClient: Client;
let testEnv: NodeJS.ProcessEnv;

const createdEmails: string[] = [];
const createdJobIds: string[] = [];
const createdSourceIds: string[] = [];

function makeTestIp(): string {
  const oct3 = Math.floor(Math.random() * 200) + 10;
  const oct4 = Math.floor(Math.random() * 200) + 10;
  return `198.51.${oct3}.${oct4}`;
}

function extractSetCookies(response: Response): Map<string, string> {
  const map = new Map<string, string>();
  const getSetCookie = (
    response.headers as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  const cookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  for (const line of cookies) {
    const firstPart = line.split(";", 1)[0] ?? "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx > 0) {
      map.set(firstPart.slice(0, eqIdx), firstPart.slice(eqIdx + 1));
    }
  }
  return map;
}

async function createSessionWithCsrf(prefix: string): Promise<{
  email: string;
  cookieHeader: string;
  csrfToken: string;
}> {
  const clientIp = makeTestIp();
  const email = `${prefix}-${randomUUID()}@radardev.test`;
  const password = "Senha!Forte#AcoesRLS2026";
  createdEmails.push(email);

  const csrfPreRes = await withAuthRoute(() =>
    handleGetCsrfRequest(new Request("http://localhost:3000/api/v1/auth/csrf"), {
      pool: appPool,
      env: testEnv,
      clientIp,
    })
  );
  const { csrfToken: anonCsrfToken } = (await csrfPreRes.json()) as {
    csrfToken: string;
  };
  const anonCsrfCookie = extractSetCookies(csrfPreRes).get("portal_csrf")!;

  await withAuthRoute(() =>
    handleRegisterRequest(
      new Request("http://localhost:3000/api/v1/auth/register", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": anonCsrfToken,
          cookie: `portal_csrf=${anonCsrfCookie}`,
        },
        body: JSON.stringify({ name: `User ${prefix}`, email, password }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );

  const loginRes = await withAuthRoute(() =>
    handleLoginRequest(
      new Request("http://localhost:3000/api/v1/auth/login", {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
          "x-csrf-token": anonCsrfToken,
          cookie: `portal_csrf=${anonCsrfCookie}`,
        },
        body: JSON.stringify({ email, password }),
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  expect(loginRes.status).toBe(200);
  const sessionCookie = extractSetCookies(loginRes).get("portal_session")!;

  // Fetch session-scoped CSRF token
  const authCsrfRes = await withAuthRoute(() =>
    handleGetCsrfRequest(
      new Request("http://localhost:3000/api/v1/auth/csrf", {
        headers: { cookie: `portal_session=${sessionCookie}` },
      }),
      { pool: appPool, env: testEnv, clientIp }
    )
  );
  const { csrfToken } = (await authCsrfRes.json()) as { csrfToken: string };
  const csrfCookie = extractSetCookies(authCsrfRes).get("portal_csrf")!;

  return {
    email,
    cookieHeader: `portal_session=${sessionCookie}; portal_csrf=${csrfCookie}`,
    csrfToken,
  };
}

async function seedJob(options: {
  title: string;
  isActive?: boolean;
  canonicalUrl?: string;
  applicationUrl?: string | null;
}): Promise<string> {
  const srcId = randomUUID();
  createdSourceIds.push(srcId);
  await migratorClient.query(
    `
    INSERT INTO app.job_sources (id, key, tenant, scope_key, adapter_type, enabled, last_success_at)
    VALUES ($1, $2, '', $3, 'http_json', true, now())
    `,
    [srcId, `actsrc_${srcId.slice(0, 6)}`, `scope_${srcId.slice(0, 6)}`]
  );

  const jobId = randomUUID();
  createdJobIds.push(jobId);
  const canonicalUrl =
    options.canonicalUrl ?? `https://boards.greenhouse.io/qa06/jobs/${jobId}`;
  const hash = createHash("sha256").update(canonicalUrl).digest("hex");

  await migratorClient.query(
    `
    INSERT INTO app.jobs (
      id, primary_source_id, canonical_url, title, description_text,
      is_active, content_hash, published_at
    )
    VALUES ($1, $2, $3, $4, 'QA06 actions test role', $5, $6, now())
    `,
    [jobId, srcId, canonicalUrl, options.title, options.isActive ?? true, hash]
  );

  await migratorClient.query(
    `
    INSERT INTO app.job_source_listings (
      job_id, source_id, external_id, canonical_url, application_url, link_rel_policy, active
    )
    VALUES ($1, $2, $3, $4, $5, 'noopener_noreferrer', true)
    `,
    [
      jobId,
      srcId,
      jobId,
      canonicalUrl,
      options.applicationUrl === undefined ? canonicalUrl : options.applicationUrl,
    ]
  );

  return jobId;
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  const migTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_MIGRATION_URL");

  appPool = new Pool({
    connectionString: appTarget.url,
    max: 6,
    connectionTimeoutMillis: 5000,
  });

  migratorClient = new Client({
    connectionString: migTarget.url,
    connectionTimeoutMillis: 5000,
  });
  await migratorClient.connect();
  await migratorClient.query("SET ROLE radardev_owner");

  testEnv = {
    ...process.env,
    APP_ENV: "test",
    APP_ORIGIN: "http://localhost:3000",
    DATABASE_URL: appTarget.url,
  };
});

afterEach(async () => {
  if (createdEmails.length > 0) {
    const emails = createdEmails.splice(0, createdEmails.length);
    await migratorClient.query(
      "DELETE FROM app.users WHERE email_normalized = ANY($1::text[])",
      [emails]
    );
  }
  if (createdJobIds.length > 0) {
    const jobIds = createdJobIds.splice(0, createdJobIds.length);
    await migratorClient.query(
      "DELETE FROM app.job_source_listings WHERE job_id = ANY($1::uuid[])",
      [jobIds]
    );
    await migratorClient.query("DELETE FROM app.jobs WHERE id = ANY($1::uuid[])", [
      jobIds,
    ]);
  }
  if (createdSourceIds.length > 0) {
    const srcIds = createdSourceIds.splice(0, createdSourceIds.length);
    await migratorClient.query(
      "DELETE FROM app.job_sources WHERE id = ANY($1::uuid[])",
      [srcIds]
    );
  }
});

afterAll(async () => {
  await migratorClient.query(
    "DELETE FROM app.rate_limit_buckets WHERE bucket_type <> 'hash_slot' AND expires_at > now() - interval '1 hour'"
  );
  await closeDbPools();
  await appPool?.end();
  await migratorClient?.end();
});

describe("QA06: ações pessoais com RLS, CSRF e integridade de links", () => {
  it("mantém saved/opened independentes, não regride status e preserva histórico após encerramento", async () => {
    const user = await createSessionWithCsrf("act-main");
    const jobId = await seedJob({
      title: "Senior Node.js Engineer",
      applicationUrl: "https://apply.empresa.com.br/roles/99",
    });
    const secondarySourceId = randomUUID();
    createdSourceIds.push(secondarySourceId);
    const primarySource = await migratorClient.query<{ primary_source_id: string }>(
      "SELECT primary_source_id FROM app.jobs WHERE id = $1::uuid",
      [jobId]
    );
    await migratorClient.query("UPDATE app.job_sources SET enabled = false WHERE id = $1::uuid", [
      primarySource.rows[0]!.primary_source_id,
    ]);
    await migratorClient.query(
      `INSERT INTO app.job_sources (id, key, tenant, scope_key, adapter_type, enabled, last_success_at)
       VALUES ($1, $2, '', $3, 'http_json', true, now())`,
      [secondarySourceId, `actalt_${secondarySourceId.slice(0, 6)}`, `scope_${secondarySourceId.slice(0, 6)}`]
    );
    await migratorClient.query(
      `INSERT INTO app.job_source_listings (
         job_id, source_id, external_id, canonical_url, application_url, link_rel_policy, active
       ) VALUES ($1, $2, $3, $4, $5, 'noopener_noreferrer', true)`,
      [
        jobId,
        secondarySourceId,
        `secondary-${jobId}`,
        `https://boards.greenhouse.io/qa06/jobs/${jobId}-secondary`,
        "https://apply.active.example/roles/secondary",
      ]
    );

    // 1. Save job -> preserves savedAt on duplicate true
    const save1Res = await withAuthRoute(() =>
      handlePutSavedJobRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/saved`, {
          method: "PUT",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({ saved: true }),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(save1Res.status).toBe(200);
    const save1 = (await save1Res.json()) as SavedMutationResponseDto;
    expect(save1.action.savedAt).toBeTruthy();
    expect(save1.action.status).toBe("none");

    // 2. Apply-click -> sets opened and applyClickedAt, preserves savedAt
    const apply1Res = await withAuthRoute(() =>
      handlePostApplyClickRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/apply-click`, {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({}),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(apply1Res.status).toBe(200);
    const apply1 = (await apply1Res.json()) as ApplyClickMutationResponseDto;
    expect(apply1.externalUrl).toBe("https://apply.active.example/roles/secondary");
    expect(apply1.externalHost).toBe("apply.active.example");
    expect(apply1.applicationSubmitted).toBe(false);
    expect(apply1.action.status).toBe("opened");
    expect(apply1.action.savedAt).toBe(save1.action.savedAt);

    // 3. Unsave clears ONLY savedAt, keeps applyClickedAt & opened
    const unsaveRes = await withAuthRoute(() =>
      handlePutSavedJobRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/saved`, {
          method: "PUT",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({ saved: false }),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(unsaveRes.status).toBe(200);
    const unsave = (await unsaveRes.json()) as SavedMutationResponseDto;
    expect(unsave.action.savedAt).toBeNull();
    expect(unsave.action.applyClickedAt).toBe(apply1.action.applyClickedAt);
    expect(unsave.action.status).toBe("opened");

    // 4. Advance status to interview, then re-clicking apply NEVER regresses to opened
    const statusRes = await withAuthRoute(() =>
      handlePatchJobStatusRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/status`, {
          method: "PATCH",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({ status: "interview" }),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(statusRes.status).toBe(200);
    const statusDto = (await statusRes.json()) as StatusMutationResponseDto;
    expect(statusDto.action.status).toBe("interview");

    const apply2Res = await withAuthRoute(() =>
      handlePostApplyClickRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/apply-click`, {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({}),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(apply2Res.status).toBe(200);
    const apply2 = (await apply2Res.json()) as ApplyClickMutationResponseDto;
    expect(apply2.action.status).toBe("interview");
    expect(apply2.action.applyClickedAt).toBe(apply1.action.applyClickedAt);

    // 5. Archived sets archivedAt and unarchiving clears it
    const archRes = await withAuthRoute(() =>
      handlePatchJobStatusRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/status`, {
          method: "PATCH",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({ status: "archived" }),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    const archBody = (await archRes.json()) as StatusMutationResponseDto;
    expect(archBody.action.archivedAt).toBeTruthy();

    const unarchRes = await withAuthRoute(() =>
      handlePatchJobStatusRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/status`, {
          method: "PATCH",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({ status: "applied" }),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    const unarchBody = (await unarchRes.json()) as StatusMutationResponseDto;
    expect(unarchBody.action.archivedAt).toBeNull();
    expect(unarchBody.action.status).toBe("applied");

    // 6. Close the job in DB -> remains in /me/job-actions history, but new apply-click is blocked (409)
    await migratorClient.query(
      "UPDATE app.jobs SET is_active = false WHERE id = $1",
      [jobId]
    );

    const historyRes = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions", {
          headers: { cookie: user.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(historyRes.status).toBe(200);
    const historyBody = (await historyRes.json()) as UserJobActionsResponseDto;
    expect(historyBody.items).toHaveLength(1);
    expect(historyBody.items[0]?.id).toBe(jobId);
    expect(historyBody.items[0]?.isActive).toBe(false);

    const closedApplyRes = await withAuthRoute(() =>
      handlePostApplyClickRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobId}/apply-click`, {
          method: "POST",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": user.csrfToken,
            cookie: user.cookieHeader,
          },
          body: JSON.stringify({}),
        }),
        jobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(closedApplyRes.status).toBe(409);
  });

  it("impede gravação quando URL externa é maliciosa e isola contas A e B via RLS", async () => {
    const userA = await createSessionWithCsrf("rls-a");
    const userB = await createSessionWithCsrf("rls-b");

    // Host localhost passa CHECK ^https://[^\s]+$ mas DEVE ser rejeitado por external-links.ts ANTES de gravar
    const unsafeJobId = await seedJob({
      title: "Unsafe Localhost Link Job",
      canonicalUrl: "https://localhost/internal-admin",
      applicationUrl: "https://127.0.0.1/steal",
    });

    const badApplyRes = await withAuthRoute(() =>
      handlePostApplyClickRequest(
        new Request(
          `http://localhost:3000/api/v1/me/jobs/${unsafeJobId}/apply-click`,
          {
            method: "POST",
            headers: {
              origin: "http://localhost:3000",
              "content-type": "application/json",
              "x-csrf-token": userA.csrfToken,
              cookie: userA.cookieHeader,
            },
            body: JSON.stringify({}),
          }
        ),
        unsafeJobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(badApplyRes.status).toBe(409);

    // Garante ZERO gravações para unsafeJobId na sessão de userA (sem burlar RLS)
    const aActionsAfterBadApply = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions", {
          headers: { cookie: userA.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    const aActionsBody = (await aActionsAfterBadApply.json()) as UserJobActionsResponseDto;
    expect(aActionsBody.items).toHaveLength(0);

    // Valid job saved by A cannot be seen by B; mutating by B creates separate RLS-isolated row
    const validJobId = await seedJob({ title: "RLS Isolation Role" });
    await withAuthRoute(() =>
      handlePutSavedJobRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${validJobId}/saved`, {
          method: "PUT",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": userA.csrfToken,
            cookie: userA.cookieHeader,
          },
          body: JSON.stringify({ saved: true }),
        }),
        validJobId,
        { pool: appPool, env: testEnv }
      )
    );

    const bListBefore = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions", {
          headers: { cookie: userB.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    const bBodyBefore = (await bListBefore.json()) as UserJobActionsResponseDto;
    expect(bBodyBefore.items).toHaveLength(0);

    // Extra userId / csrf missing rejection
    const missingCsrfRes = await withAuthRoute(() =>
      handlePutSavedJobRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${validJobId}/saved`, {
          method: "PUT",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            cookie: userB.cookieHeader,
          },
          body: JSON.stringify({ saved: true }),
        }),
        validJobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(missingCsrfRes.status).toBe(403);

    const extraUserIdRes = await withAuthRoute(() =>
      handlePutSavedJobRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${validJobId}/saved`, {
          method: "PUT",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": userB.csrfToken,
            cookie: userB.cookieHeader,
          },
          body: JSON.stringify({ saved: true, userId: "hijack" }),
        }),
        validJobId,
        { pool: appPool, env: testEnv }
      )
    );
    expect(extraUserIdRes.status).toBe(400);
  });

  it("pagina /me/job-actions sem omissões/duplicatas com status_updated_at em microssegundos, now() e isolamento A/B", async () => {
    const userA = await createSessionWithCsrf("act-us-a");
    const userB = await createSessionWithCsrf("act-us-b");

    const userARes = await migratorClient.query<{ id: string }>(
      "SELECT id FROM app.users WHERE email_normalized = $1",
      [userA.email]
    );
    const userAId = userARes.rows[0].id;

    const job900a = await seedJob({ title: "Micros Action 900a" });
    const job900b = await seedJob({ title: "Micros Action 900b" });
    const job456a = await seedJob({ title: "Micros Action 456a" });
    const job456b = await seedJob({ title: "Micros Action 456b" });
    const job100 = await seedJob({ title: "Micros Action 100" });
    const jobNow = await seedJob({ title: "Micros Action Real Now" });

    for (const jid of [job900a, job900b, job456a, job456b, job100]) {
      const res = await withAuthRoute(() =>
        handlePutSavedJobRequest(
          new Request(`http://localhost:3000/api/v1/me/jobs/${jid}/saved`, {
            method: "PUT",
            headers: {
              origin: "http://localhost:3000",
              "content-type": "application/json",
              "x-csrf-token": userA.csrfToken,
              cookie: userA.cookieHeader,
            },
            body: JSON.stringify({ saved: true }),
          }),
          jid,
          { pool: appPool, env: testEnv }
        )
      );
      expect(res.status).toBe(200);
    }

    // Grava o último via now() de transação real (será o mais recente no topo)
    const realNowRes = await withAuthRoute(() =>
      handlePatchJobStatusRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${jobNow}/status`, {
          method: "PATCH",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": userA.csrfToken,
            cookie: userA.cookieHeader,
          },
          body: JSON.stringify({ status: "applied" }),
        }),
        jobNow,
        { pool: appPool, env: testEnv }
      )
    );
    expect(realNowRes.status).toBe(200);

    // Ajusta status_updated_at para frações no mesmo milissegundo sob RLS de A
    await withUserTransaction(
      { userId: userAId, sessionId: randomUUID(), expiresAt: new Date(Date.now() + 60_000) },
      async (tx) => {
        await tx.execute(
          `UPDATE app.user_job_actions SET status_updated_at = '2026-12-02T05:00:00.123900Z'::timestamptz WHERE user_id = '${userAId}'::uuid AND job_id IN ('${job900a}'::uuid, '${job900b}'::uuid)`
        );
        await tx.execute(
          `UPDATE app.user_job_actions SET status_updated_at = '2026-12-02T05:00:00.123456Z'::timestamptz WHERE user_id = '${userAId}'::uuid AND job_id IN ('${job456a}'::uuid, '${job456b}'::uuid)`
        );
        await tx.execute(
          `UPDATE app.user_job_actions SET status_updated_at = '2026-12-02T05:00:00.123100Z'::timestamptz WHERE user_id = '${userAId}'::uuid AND job_id = '${job100}'::uuid`
        );
      },
      { pool: appPool }
    );

    const expectedOrder = [
      jobNow,
      ...[job900a, job900b].sort((a, b) => b.localeCompare(a)),
      ...[job456a, job456b].sort((a, b) => b.localeCompare(a)),
      job100,
    ];

    async function collectActionPages(limit: number): Promise<{ ids: string[]; cursors: string[] }> {
      const ids: string[] = [];
      const cursors: string[] = [];
      let cursor: string | null = null;
      let firstAsOf: string | null = null;

      do {
        const cursorQuery = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
        const res = await withAuthRoute(() =>
          handleListUserJobActionsRequest(
            new Request(
              `http://localhost:3000/api/v1/me/job-actions?limit=${limit}${cursorQuery}`,
              { headers: { cookie: userA.cookieHeader } }
            ),
            { pool: appPool, env: testEnv }
          )
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as UserJobActionsResponseDto;
        expect(body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
        if (!firstAsOf) firstAsOf = body.asOf;
        else expect(body.asOf).toBe(firstAsOf);

        ids.push(...body.items.map((i) => i.id));
        if (body.nextCursor) cursors.push(body.nextCursor);
        cursor = body.nextCursor;
      } while (cursor);

      return { ids, cursors };
    }

    const resLimit1 = await collectActionPages(1);
    expect(resLimit1.ids).toEqual(expectedOrder);

    const resLimit2 = await collectActionPages(2);
    expect(resLimit2.ids).toEqual(expectedOrder);

    // Isolamento A/B + replay de cursor de A por B retorna 409
    const bList = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions", {
          headers: { cookie: userB.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    expect(((await bList.json()) as UserJobActionsResponseDto).items).toHaveLength(0);

    const replayByB = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request(
          `http://localhost:3000/api/v1/me/job-actions?limit=2&cursor=${encodeURIComponent(resLimit2.cursors[0]!)}`,
          { headers: { cookie: userB.cookieHeader } }
        ),
        { pool: appPool, env: testEnv }
      )
    );
    expect(replayByB.status).toBe(409);

    // Atualização concorrente após asOf da página 1 não gera duplicata na travessia
    const p1Res = await withAuthRoute(() =>
      handleListUserJobActionsRequest(
        new Request("http://localhost:3000/api/v1/me/job-actions?limit=2", {
          headers: { cookie: userA.cookieHeader },
        }),
        { pool: appPool, env: testEnv }
      )
    );
    const p1Body = (await p1Res.json()) as UserJobActionsResponseDto;
    expect(p1Body.items.map((x) => x.id)).toEqual(expectedOrder.slice(0, 2));

    // Atualiza job100 via API (updated_at > p1Body.asOf); página 2+ não deve duplicar nem deslocar
    await withAuthRoute(() =>
      handlePatchJobStatusRequest(
        new Request(`http://localhost:3000/api/v1/me/jobs/${job100}/status`, {
          method: "PATCH",
          headers: {
            origin: "http://localhost:3000",
            "content-type": "application/json",
            "x-csrf-token": userA.csrfToken,
            cookie: userA.cookieHeader,
          },
          body: JSON.stringify({ status: "interview" }),
        }),
        job100,
        { pool: appPool, env: testEnv }
      )
    );

    const traversedIds = [...p1Body.items.map((x) => x.id)];
    let cur = p1Body.nextCursor;
    while (cur) {
      const nextRes = await withAuthRoute(() =>
        handleListUserJobActionsRequest(
          new Request(
            `http://localhost:3000/api/v1/me/job-actions?limit=2&cursor=${encodeURIComponent(cur!)}`,
            { headers: { cookie: userA.cookieHeader } }
          ),
          { pool: appPool, env: testEnv }
        )
      );
      const nextBody = (await nextRes.json()) as UserJobActionsResponseDto;
      traversedIds.push(...nextBody.items.map((x) => x.id));
      cur = nextBody.nextCursor;
    }
    expect(new Set(traversedIds).size).toBe(traversedIds.length);
    expect(traversedIds).toEqual(expectedOrder.slice(0, 5));
  });
});
