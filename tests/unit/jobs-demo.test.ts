import { describe, expect, it } from "vitest";
import * as demoRoute from "../../app/api/v1/demo/jobs/route";
import { DEMO_JOBS } from "@/fixtures/demo-jobs";

describe("GET /api/v1/demo/jobs (público e sem banco)", () => {
  it("funciona sem sessão e sem DATABASE_URL com exatamente 6 fixtures sintéticas e sem URI navegável", async () => {
    const previousDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "";
    try {
      const response = await demoRoute.GET(
        new Request("http://localhost:3000/api/v1/demo/jobs")
      );
      expect(response.status).toBe(200);
      const body = await response.json();

      expect(body.demo).toBe(true);
      expect(body.total).toBe(6);
      expect(body.items).toHaveLength(DEMO_JOBS.length);

      const serialized = JSON.stringify(body);
      expect(serialized).not.toMatch(/https?:\/\//i);

      for (const item of body.items) {
        expect(item.id.startsWith("demo-")).toBe(true);
        expect(item.demo).toBe(true);
        expect(item.externalHost).toBeNull();
        expect(item.attribution).toEqual([]);
        expect(item.myAction).toBeNull();
      }
    } finally {
      if (previousDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = previousDbUrl;
      }
    }
  });

  it("filtra por stack, work_mode e alias .NET/C# e rejeita parâmetros inválidos ou POST", async () => {
    const dotnetResp = await demoRoute.GET(
      new Request("http://localhost:3000/api/v1/demo/jobs?q=.NET&work_mode=remote")
    );
    expect(dotnetResp.status).toBe(200);
    const dotnetBody = await dotnetResp.json();
    expect(dotnetBody.total).toBe(1);
    expect(dotnetBody.items[0].id).toBe("demo-dotnet-csharp-junior");

    const hybridResp = await demoRoute.GET(
      new Request("http://localhost:3000/api/v1/demo/jobs?work_mode=hybrid")
    );
    expect(hybridResp.status).toBe(200);
    const hybridBody = await hybridResp.json();
    expect(hybridBody.total).toBe(1);
    expect(hybridBody.items[0].id).toBe("demo-node-clt-mid");

    const badQuery = await demoRoute.GET(
      new Request("http://localhost:3000/api/v1/demo/jobs?cursor=forbidden")
    );
    expect(badQuery.status).toBe(400);

    const methodNotAllowed = await demoRoute.POST();
    expect(methodNotAllowed.status).toBe(405);
    expect(methodNotAllowed.headers.get("Allow")).toBe("GET, HEAD");
  });
});
