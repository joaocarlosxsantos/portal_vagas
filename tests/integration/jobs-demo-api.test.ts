import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbPools } from "@/db/client";
import { assertSafeTestTarget } from "@/db/guard";
import * as demoRoute from "../../app/api/v1/demo/jobs/route";
import * as jobsRoute from "../../app/api/v1/jobs/route";
import * as jobDetailRoute from "../../app/api/v1/jobs/[id]/route";
import * as meActionsRoute from "../../app/api/v1/me/job-actions/route";
import * as meSavedRoute from "../../app/api/v1/me/jobs/[id]/saved/route";
import * as meApplyRoute from "../../app/api/v1/me/jobs/[id]/apply-click/route";
import * as meStatusRoute from "../../app/api/v1/me/jobs/[id]/status/route";

let previousDbUrl: string | undefined;

beforeAll(() => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  previousDbUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = appTarget.url;
  process.env.APP_ENV = "test";
  process.env.APP_ORIGIN = "http://localhost:3000";
});

afterAll(async () => {
  await closeDbPools();
  if (previousDbUrl === undefined) {
    delete process.env.DATABASE_URL;
  } else {
    process.env.DATABASE_URL = previousDbUrl;
  }
});

describe("QA06: contratos HTTP públicos/privados e 405/Allow", () => {
  it("mantém /demo/jobs público mesmo sem DATABASE_URL enquanto /jobs e /me/* exigem sessão (401)", async () => {
    const savedUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "";
    try {
      const demoRes = await demoRoute.GET(
        new Request("http://localhost:3000/api/v1/demo/jobs")
      );
      expect(demoRes.status).toBe(200);
      const demoBody = await demoRes.json();
      expect(demoBody.demo).toBe(true);
      expect(demoBody.total).toBe(6);
    } finally {
      process.env.DATABASE_URL = savedUrl;
    }

    const unauthJobs = await jobsRoute.GET(
      new Request("http://localhost:3000/api/v1/jobs")
    );
    expect(unauthJobs.status).toBe(401);
    expect(unauthJobs.headers.get("cache-control")).toBe("private, no-store");

    const fakeUuid = "00000000-0000-4000-8000-000000000001";
    const unauthDetail = await jobDetailRoute.GET(
      new Request(`http://localhost:3000/api/v1/jobs/${fakeUuid}`),
      { params: Promise.resolve({ id: fakeUuid }) }
    );
    expect(unauthDetail.status).toBe(401);

    const unauthActions = await meActionsRoute.GET(
      new Request("http://localhost:3000/api/v1/me/job-actions")
    );
    expect(unauthActions.status).toBe(401);

    const unauthSaved = await meSavedRoute.PUT(
      new Request(`http://localhost:3000/api/v1/me/jobs/${fakeUuid}/saved`, {
        method: "PUT",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ saved: true }),
      }),
      { params: Promise.resolve({ id: fakeUuid }) }
    );
    expect(unauthSaved.status).toBe(401);

    const unauthApply = await meApplyRoute.POST(
      new Request(`http://localhost:3000/api/v1/me/jobs/${fakeUuid}/apply-click`, {
        method: "POST",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: fakeUuid }) }
    );
    expect(unauthApply.status).toBe(401);

    const unauthStatus = await meStatusRoute.PATCH(
      new Request(`http://localhost:3000/api/v1/me/jobs/${fakeUuid}/status`, {
        method: "PATCH",
        headers: {
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: fakeUuid }) }
    );
    expect(unauthStatus.status).toBe(401);
  });

  it("retorna 405 com Allow explícito para métodos não previstos", async () => {
    const jobsPost = await jobsRoute.POST();
    expect(jobsPost.status).toBe(405);
    expect(jobsPost.headers.get("Allow")).toBe("GET, HEAD");

    const savedGet = await meSavedRoute.GET();
    expect(savedGet.status).toBe(405);
    expect(savedGet.headers.get("Allow")).toBe("PUT");

    const applyPatch = await meApplyRoute.PATCH();
    expect(applyPatch.status).toBe(405);
    expect(applyPatch.headers.get("Allow")).toBe("POST");

    const statusPost = await meStatusRoute.POST();
    expect(statusPost.status).toBe(405);
    expect(statusPost.headers.get("Allow")).toBe("PATCH");
  });
});
