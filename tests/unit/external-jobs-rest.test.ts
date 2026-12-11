import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const JOB_UUID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  authenticateExternalRequest: vi.fn(),
  updateUserJobStatusForUser: vi.fn(),
}));

vi.mock("@/services/external-api/auth", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/services/external-api/auth")>();
  return {
    ...actual,
    authenticateExternalRequest: mocks.authenticateExternalRequest,
  };
});

vi.mock("@/services/jobs/actions", () => ({
  updateUserJobStatusForUser: mocks.updateUserJobStatusForUser,
}));

import { ValidationError } from "@/lib/errors";
import { POST as postApplied } from "../../app/api/v1/external/jobs/[id]/applied/route";
import { PATCH as patchStatus } from "../../app/api/v1/external/jobs/[id]/status/route";

describe("External REST job status routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("PATCH /api/v1/external/jobs/[id]/status returns 401 when unauthenticated", async () => {
    mocks.authenticateExternalRequest.mockResolvedValueOnce(null);

    const res = await patchStatus(
      new Request(`https://app.test/api/v1/external/jobs/${JOB_UUID}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("PATCH /api/v1/external/jobs/[id]/status updates status for authenticated user", async () => {
    mocks.authenticateExternalRequest.mockResolvedValueOnce({
      userId: USER_UUID,
    });
    mocks.updateUserJobStatusForUser.mockResolvedValueOnce({
      action: {
        jobId: JOB_UUID,
        savedAt: null,
        applyClickedAt: null,
        status: "interview",
        statusUpdatedAt: "2026-12-11T15:00:00.000Z",
        archivedAt: null,
      },
    });

    const res = await patchStatus(
      new Request(`https://app.test/api/v1/external/jobs/${JOB_UUID}/status`, {
        method: "PATCH",
        headers: {
          authorization: "Bearer radardev_v1.payload.sig",
          "content-type": "application/json",
        },
        body: JSON.stringify({ status: "interview" }),
      }),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(200);
    expect(mocks.updateUserJobStatusForUser).toHaveBeenCalledWith(
      USER_UUID,
      JOB_UUID,
      "interview"
    );
    const json = (await res.json()) as { action: { status: string } };
    expect(json.action.status).toBe("interview");
  });

  it("PATCH /api/v1/external/jobs/[id]/status rejects invalid UUID and invalid status", async () => {
    mocks.authenticateExternalRequest.mockResolvedValue({
      userId: USER_UUID,
    });
    mocks.updateUserJobStatusForUser.mockRejectedValueOnce(
      new ValidationError("Identificador id inválido.")
    );

    const badUuid = await patchStatus(
      new Request("https://app.test/api/v1/external/jobs/not-a-uuid/status", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "applied" }),
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(badUuid.status).toBe(400);

    const badStatus = await patchStatus(
      new Request(`https://app.test/api/v1/external/jobs/${JOB_UUID}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "invalid_status" }),
      }),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );
    expect(badStatus.status).toBe(400);
  });

  it("POST /api/v1/external/jobs/[id]/applied marks job as applied", async () => {
    mocks.authenticateExternalRequest.mockResolvedValueOnce({
      userId: USER_UUID,
    });
    mocks.updateUserJobStatusForUser.mockResolvedValueOnce({
      action: {
        jobId: JOB_UUID,
        savedAt: null,
        applyClickedAt: null,
        status: "applied",
        statusUpdatedAt: "2026-12-11T15:00:00.000Z",
        archivedAt: null,
      },
    });

    const res = await postApplied(
      new Request(`https://app.test/api/v1/external/jobs/${JOB_UUID}/applied`, {
        method: "POST",
        headers: { authorization: "Bearer radardev_v1.payload.sig" },
      }),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(200);
    expect(mocks.updateUserJobStatusForUser).toHaveBeenCalledWith(
      USER_UUID,
      JOB_UUID,
      "applied"
    );
  });
});
