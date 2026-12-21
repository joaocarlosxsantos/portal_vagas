import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_JOBS, FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import { listDocuments } from "@/db/repositories/documents";
import { upsertProfile } from "@/db/repositories/profiles";
import { documents, profiles } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";
import { NotFoundError, ValidationError } from "@/lib/errors";
import {
  getProfileForExternalUser,
  saveDraftForExternalUser,
  scoreJobForExternalUser,
} from "@/services/mcp/profile-tools";
import { EMPTY_PROFILE } from "@/services/profile/schemas";

let appPool: Pool;

const userA = FIXTURE_USERS[0];
const userB = FIXTURE_USERS[1];
const sampleJob = FIXTURE_JOBS[0];

function makeCtx(userId: string) {
  return {
    userId,
    sessionId: "55555555-5555-4555-8555-555555555501",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  };
}

beforeAll(async () => {
  const appTarget = assertSafeTestTarget(process.env, "TEST_DATABASE_URL");
  appPool = new Pool({
    connectionString: appTarget.url,
    max: 1,
    connectionTimeoutMillis: 5000,
  });
});

afterAll(async () => {
  if (appPool) {
    for (const user of [userA, userB]) {
      await withUserTransaction(
        makeCtx(user.id),
        async (tx) => {
          await tx.delete(documents).where(eq(documents.userId, user.id));
          await tx.delete(profiles).where(eq(profiles.userId, user.id));
        },
        { pool: appPool }
      ).catch(() => undefined);
    }
    await appPool.end();
  }
});

describe("T4: isolamento RLS nas tools MCP get_profile, score_job e save_draft", () => {
  it("isola perfil, match e rascunhos entre usuário A e usuário B", async () => {
    await withUserTransaction(
      makeCtx(userA.id),
      (tx) =>
        upsertProfile(tx, userA.id, {
          ...EMPTY_PROFILE,
          headline: "Desenvolvedor TypeScript",
          skills: [{ name: "TypeScript", years: 4 }],
          experiences: [
            {
              company: "Empresa Alpha",
              role: "Desenvolvedor TypeScript",
              startDate: "2022-01",
              endDate: null,
              current: true,
              description: "APIs Node",
              bullets: [],
            },
          ],
          languages: [{ name: "Português", level: "Nativo" }],
        }),
      { pool: appPool }
    );

    await withUserTransaction(
      makeCtx(userB.id),
      (tx) =>
        upsertProfile(tx, userB.id, {
          ...EMPTY_PROFILE,
          headline: "Staff Rust Engineer",
          skills: [{ name: "Rust", years: 6 }],
          experiences: [
            {
              company: "Empresa Beta",
              role: "Staff Rust Engineer",
              startDate: "2020-01",
              endDate: null,
              current: true,
              description: "Sistemas em Rust",
              bullets: [],
            },
          ],
          languages: [{ name: "Inglês", level: "Fluente" }],
        }),
      { pool: appPool }
    );

    const profileA = await getProfileForExternalUser(userA.id, { pool: appPool });
    expect(profileA.profile.headline).toBe("Desenvolvedor TypeScript");
    expect(profileA.profile.skills.map((s) => s.name)).toEqual(["TypeScript"]);

    const scoreA = await scoreJobForExternalUser(userA.id, sampleJob.id, {
      pool: appPool,
    });
    expect(scoreA.jobId).toBe(sampleJob.id);
    expect(scoreA.match.isProfileEmpty).toBe(false);

    await expect(
      scoreJobForExternalUser(
        userA.id,
        "99999999-9999-4999-8999-999999999999",
        { pool: appPool }
      )
    ).rejects.toThrow(NotFoundError);

    // Usuário A não consegue salvar rascunho com fatos apenas do perfil de B
    await expect(
      saveDraftForExternalUser(
        userA.id,
        {
          jobId: sampleJob.id,
          kind: "resume",
          content: "Trabalhei na Empresa Beta com Rust.",
        },
        { pool: appPool }
      )
    ).rejects.toThrow(ValidationError);

    // Usuário A salva rascunho válido e usuário B não enxerga o documento
    const saved = await saveDraftForExternalUser(
      userA.id,
      {
        jobId: sampleJob.id,
        kind: "cover_letter",
        content:
          "Atuei como Desenvolvedor TypeScript na Empresa Alpha utilizando TypeScript.",
      },
      { pool: appPool }
    );
    expect(saved.document.userId).toBe(userA.id);
    expect(saved.document.jobId).toBe(sampleJob.id);

    const docsB = await withUserTransaction(
      makeCtx(userB.id),
      (tx) => listDocuments(tx, userB.id),
      { pool: appPool }
    );
    expect(docsB.some((d) => d.id === saved.document.id)).toBe(false);
  });
});
