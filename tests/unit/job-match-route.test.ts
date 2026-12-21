import { beforeEach, describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "@/lib/errors";
import { EMPTY_PROFILE, type ProfileDto } from "@/services/profile/schemas";
import type { JobDetailDto } from "@/services/jobs/dto";

const USER_UUID = "11111111-1111-4111-8111-111111111111";
const JOB_UUID = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  withAuthenticatedTransaction: vi.fn(),
  enforceAuthenticatedUserReadRateLimit: vi.fn(),
  findCatalogJobDetailById: vi.fn(),
  getProfileByUserId: vi.fn(),
}));

vi.mock("@/services/auth/dal", () => ({
  requireSession: mocks.requireSession,
  withAuthenticatedTransaction: mocks.withAuthenticatedTransaction,
}));

vi.mock("@/services/security/rate-limit", () => ({
  enforceAuthenticatedUserReadRateLimit:
    mocks.enforceAuthenticatedUserReadRateLimit,
}));

vi.mock("@/db/repositories/jobs", () => ({
  findCatalogJobDetailById: mocks.findCatalogJobDetailById,
}));

vi.mock("@/db/repositories/profiles", () => ({
  getProfileByUserId: mocks.getProfileByUserId,
}));

import { GET, POST } from "../../app/api/v1/me/jobs/[id]/match/route";

function makeJobDetail(overrides: Partial<JobDetailDto> = {}): JobDetailDto {
  return {
    id: JOB_UUID,
    title: "Senior TypeScript Engineer",
    company: "Acme Corp",
    descriptionText: "Node.js and TypeScript backend role.",
    stackTags: ["TypeScript", "Node.js"],
    contractType: "clt",
    workMode: "remote",
    seniority: "senior",
    location: "Remoto",
    country: "BR",
    eligibleCountries: ["BR"],
    salary: null,
    publishedAt: "2026-12-01T12:00:00.000Z",
    expiresAt: null,
    isActive: true,
    source: { id: "33333333-3333-4333-8333-333333333333", key: "gupy", label: "Gupy" },
    externalHost: "acme.gupy.io",
    externalUrl: "https://acme.gupy.io/jobs/1",
    attribution: [],
    myAction: null,
    ...overrides,
  };
}

describe("GET /api/v1/me/jobs/[id]/match", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSession.mockResolvedValue({
      userId: USER_UUID,
      tokenHash: "a".repeat(64),
    });
    mocks.enforceAuthenticatedUserReadRateLimit.mockResolvedValue(undefined);
    mocks.withAuthenticatedTransaction.mockImplementation(
      async (
        _req: Request,
        cb: (tx: unknown, ctx: { userId: string }) => Promise<unknown>
      ) => cb({}, { userId: USER_UUID })
    );
  });

  it("retorna 401 quando sessão está ausente", async () => {
    mocks.requireSession.mockRejectedValue(
      new UnauthorizedError("Autenticação necessária.")
    );

    const res = await GET(
      new Request(`http://localhost:3000/api/v1/me/jobs/${JOB_UUID}/match`),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(401);
    expect(mocks.findCatalogJobDetailById).not.toHaveBeenCalled();
  });

  it("retorna 400 quando id da vaga não é UUID válido", async () => {
    const res = await GET(
      new Request("http://localhost:3000/api/v1/me/jobs/not-a-uuid/match"),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );

    expect(res.status).toBe(400);
    expect(mocks.findCatalogJobDetailById).not.toHaveBeenCalled();
  });

  it("retorna 404 quando a vaga não existe", async () => {
    mocks.findCatalogJobDetailById.mockResolvedValue(null);

    const res = await GET(
      new Request(`http://localhost:3000/api/v1/me/jobs/${JOB_UUID}/match`),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(404);
    expect(mocks.getProfileByUserId).not.toHaveBeenCalled();
  });

  it("retorna 200 com score null e dica quando o perfil está vazio", async () => {
    mocks.findCatalogJobDetailById.mockResolvedValue(makeJobDetail());
    const emptyDto: ProfileDto = { ...EMPTY_PROFILE, updatedAt: null };
    mocks.getProfileByUserId.mockResolvedValue(emptyDto);

    const res = await GET(
      new Request(`http://localhost:3000/api/v1/me/jobs/${JOB_UUID}/match`),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as {
      match: {
        score: number | null;
        isProfileEmpty: boolean;
        emptyProfileHint: string | null;
      };
    };
    expect(body.match.isProfileEmpty).toBe(true);
    expect(body.match.score).toBeNull();
    expect(body.match.emptyProfileHint).toBeTruthy();
  });

  it("retorna 200 com score calculado, skills casadas e lacunas quando perfil preenchido", async () => {
    mocks.findCatalogJobDetailById.mockResolvedValue(
      makeJobDetail({
        title: "Pessoa Desenvolvedora Backend Senior",
        descriptionText:
          "Vaga para atuar com Node.js, TypeScript e Docker em arquitetura escalável.",
        stackTags: ["TypeScript", "Node.js", "Docker"],
      })
    );
    const filledProfile: ProfileDto = {
      ...EMPTY_PROFILE,
      headline: "Senior Backend Developer",
      skills: [
        { name: "ts", years: 5 },
        { name: "node", years: 4 },
      ],
      languages: [{ name: "Português", level: "Nativo" }],
      updatedAt: "2026-12-10T10:00:00.000Z",
    };
    mocks.getProfileByUserId.mockResolvedValue(filledProfile);

    const res = await GET(
      new Request(`http://localhost:3000/api/v1/me/jobs/${JOB_UUID}/match`),
      { params: Promise.resolve({ id: JOB_UUID }) }
    );

    expect(res.status).toBe(200);
    expect(mocks.enforceAuthenticatedUserReadRateLimit).toHaveBeenCalledWith({
      userId: USER_UUID,
    });
    const body = (await res.json()) as {
      match: {
        score: number | null;
        isProfileEmpty: boolean;
        matchedSkills: string[];
        missingSkills: string[];
      };
    };
    expect(body.match.isProfileEmpty).toBe(false);
    expect(body.match.score).toBe(80);
    expect(body.match.matchedSkills).toEqual(["TypeScript", "Node.js"]);
    expect(body.match.missingSkills).toEqual(["Docker"]);
  });

  it("retorna 405 para métodos não permitidos", async () => {
    const res = await POST();
    expect(res.status).toBe(405);
  });
});
