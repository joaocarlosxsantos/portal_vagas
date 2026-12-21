import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { FIXTURE_JOBS, FIXTURE_USERS } from "@/db/fixtures";
import { assertSafeTestTarget } from "@/db/guard";
import { findCatalogJobDetailById } from "@/db/repositories/jobs";
import { getProfileByUserId, upsertProfile } from "@/db/repositories/profiles";
import { profiles } from "@/db/schema";
import { withUserTransaction } from "@/db/with-user-transaction";
import { matchJobToProfile } from "@/services/match/engine";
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
    await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => tx.delete(profiles).where(eq(profiles.userId, userA.id)),
      { pool: appPool }
    ).catch(() => undefined);
    await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => tx.delete(profiles).where(eq(profiles.userId, userB.id)),
      { pool: appPool }
    ).catch(() => undefined);
    await appPool.end();
  }
});

describe("T2: isolamento RLS no cálculo de match", () => {
  it("usuário A com perfil vazio não herda dados do perfil preenchido de B", async () => {
    await withUserTransaction(
      makeCtx(userB.id),
      (tx) =>
        upsertProfile(tx, userB.id, {
          ...EMPTY_PROFILE,
          headline: "Senior Fullstack Engineer",
          skills: [
            { name: "C#", years: 6 },
            { name: ".NET", years: 6 },
            { name: "PostgreSQL", years: 5 },
            { name: "Docker", years: 4 },
          ],
          languages: [{ name: "Português", level: "Nativo" }],
        }),
      { pool: appPool }
    );

    await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => tx.delete(profiles).where(eq(profiles.userId, userA.id)),
      { pool: appPool }
    );

    const matchAsA = await withUserTransaction(
      makeCtx(userA.id),
      async (tx) => {
        const job = await findCatalogJobDetailById(tx, {
          userId: userA.id,
          jobId: sampleJob.id,
        });
        expect(job).not.toBeNull();
        const profileA = await getProfileByUserId(tx, userA.id);
        return matchJobToProfile(profileA, job!);
      },
      { pool: appPool }
    );

    expect(matchAsA.isProfileEmpty).toBe(true);
    expect(matchAsA.score).toBeNull();

    const matchAsB = await withUserTransaction(
      makeCtx(userB.id),
      async (tx) => {
        const job = await findCatalogJobDetailById(tx, {
          userId: userB.id,
          jobId: sampleJob.id,
        });
        expect(job).not.toBeNull();
        const profileB = await getProfileByUserId(tx, userB.id);
        return matchJobToProfile(profileB, job!);
      },
      { pool: appPool }
    );

    expect(matchAsB.isProfileEmpty).toBe(false);
    expect(matchAsB.score).not.toBeNull();
    expect(matchAsB.score!).toBeGreaterThan(50);
  });
});
