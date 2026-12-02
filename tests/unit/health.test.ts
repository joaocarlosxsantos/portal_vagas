import { describe, expect, it } from "vitest";
import { GET, POST } from "../../app/api/v1/health/route";
import { getHealthPayload } from "@/services/health";

describe("health service and route", () => {
  it("retorna payload mínimo esperado sem campos internos", () => {
    expect(getHealthPayload()).toEqual({
      status: "ok",
      service: "radardev",
    });
  });

  it("GET retorna 200 JSON com Cache-Control no-store", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "radardev",
    });
  });

  it("POST retorna 405 Method Not Allowed com Allow e no-store", async () => {
    const response = POST();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      error: "method_not_allowed",
    });
  });
});
