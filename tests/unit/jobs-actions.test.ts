import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  NotFoundError,
  UnauthorizedError,
} from "@/lib/errors";
import {
  handlePatchJobStatusRequest,
  handlePostApplyClickRequest,
  handlePutSavedJobRequest,
} from "@/services/jobs/actions";

const { requireSession, withAuthenticatedTransaction, repo } = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  repo: {
    setUserJobSavedState: vi.fn(),
    recordUserJobApplyClick: vi.fn(),
    updateUserJobStatus: vi.fn(),
  },
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession,
  withAuthenticatedTransaction,
}));
vi.mock("@/services/auth/origin", () => ({ assertAllowedMutationOrigin: vi.fn() }));
vi.mock("@/services/auth/csrf", () => ({ assertRequestCsrf: vi.fn() }));
vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserRateLimit: vi.fn(),
  enforceAuthenticatedUserReadRateLimit: vi.fn(),
}));
vi.mock("@/db/repositories/job-actions", () => repo);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const JOB_ID = "11111111-1111-4111-8111-111111111111";

const session = { userId: USER_ID, tokenHash: "hash" };

function jsonRequest(body: unknown): Request {
  return new Request(`https://radardev.example/api/v1/me/jobs/${JOB_ID}/x`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("ações de vaga do usuário (handlers sem banco)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireSession.mockResolvedValue(session);
    withAuthenticatedTransaction.mockImplementation(
      async (_request: Request, callback: (tx: unknown, ctx: { userId: string }) => unknown) =>
        callback({}, { userId: USER_ID })
    );
  });

  describe("PUT saved", () => {
    it("retorna 401 sem sessão e não toca no repositório", async () => {
      requireSession.mockRejectedValueOnce(new UnauthorizedError());
      await expect(
        handlePutSavedJobRequest(jsonRequest({ saved: true }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 401 });
      expect(repo.setUserJobSavedState).not.toHaveBeenCalled();
    });

    it("retorna 404 quando a vaga não existe ou é de outro usuário", async () => {
      repo.setUserJobSavedState.mockRejectedValueOnce(new NotFoundError("Ação da vaga não encontrada."));
      await expect(
        handlePutSavedJobRequest(jsonRequest({ saved: true }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(repo.setUserJobSavedState).toHaveBeenCalledWith(
        expect.anything(),
        { userId: USER_ID, jobId: JOB_ID, saved: true }
      );
    });

    it("retorna 400 para body inválido", async () => {
      await expect(
        handlePutSavedJobRequest(jsonRequest({ saved: "sim" }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(repo.setUserJobSavedState).not.toHaveBeenCalled();
    });
  });

  describe("POST apply-click", () => {
    it("retorna 401 sem sessão", async () => {
      requireSession.mockRejectedValueOnce(new UnauthorizedError());
      await expect(handlePostApplyClickRequest(jsonRequest({}), JOB_ID)).rejects.toMatchObject({
        statusCode: 401,
      });
    });

    it("retorna 404 para vaga inexistente ou de outro usuário", async () => {
      repo.recordUserJobApplyClick.mockRejectedValueOnce(new NotFoundError("Vaga não encontrada."));
      await expect(handlePostApplyClickRequest(jsonRequest({}), JOB_ID)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it("retorna 400 para campos extras no body (schema estrito)", async () => {
      await expect(
        handlePostApplyClickRequest(jsonRequest({ extra: 1 }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(repo.recordUserJobApplyClick).not.toHaveBeenCalled();
    });
  });

  describe("PATCH status", () => {
    it("retorna 401 sem sessão", async () => {
      requireSession.mockRejectedValueOnce(new UnauthorizedError());
      await expect(
        handlePatchJobStatusRequest(jsonRequest({ status: "applied" }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 401 });
    });

    it("retorna 404 para ação inexistente ou de outro usuário", async () => {
      repo.updateUserJobStatus.mockRejectedValueOnce(new NotFoundError("Ação da vaga não encontrada."));
      await expect(
        handlePatchJobStatusRequest(jsonRequest({ status: "applied" }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it("retorna 400 para status fora do enum", async () => {
      await expect(
        handlePatchJobStatusRequest(jsonRequest({ status: "status-inventado" }), JOB_ID)
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(repo.updateUserJobStatus).not.toHaveBeenCalled();
    });

    it("retorna 400 para id que não é UUID, antes de consultar o banco", async () => {
      await expect(
        handlePatchJobStatusRequest(jsonRequest({ status: "applied" }), "nao-e-uuid")
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(repo.updateUserJobStatus).not.toHaveBeenCalled();
    });
  });
});
