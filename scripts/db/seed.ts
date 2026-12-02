import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import {
  FIXTURE_JOBS,
  FIXTURE_JOB_SOURCES,
  FIXTURE_USERS,
  FIXTURE_USER_JOB_ACTIONS,
} from "../../src/db/fixtures.ts";
import { assertSafeSeedTarget } from "../../src/db/guard.ts";
import {
  jobSourceListings,
  jobSources,
  jobs,
  userJobActions,
  users,
} from "../../src/db/schema.ts";

async function main(): Promise<void> {
  const { target, url, appUrl, identity } = assertSafeSeedTarget(process.env);
  const ownerClient = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
  });
  const appClient = new Client({
    connectionString: appUrl,
    connectionTimeoutMillis: 5000,
  });

  await ownerClient.connect();
  try {
    await ownerClient.query("SET ROLE radardev_owner");
    const db = drizzle(ownerClient);

    await db.transaction(async (tx) => {
      for (const user of FIXTURE_USERS) {
        await tx
          .insert(users)
          .values({
            id: user.id,
            name: user.name,
            emailNormalized: user.emailNormalized,
            passwordHash: user.passwordHash,
            active: true,
          })
          .onConflictDoUpdate({
            target: users.emailNormalized,
            set: {
              name: sql`excluded.name`,
              active: true,
            },
          });
      }

      for (const source of FIXTURE_JOB_SOURCES) {
        await tx
          .insert(jobSources)
          .values({
            id: source.id,
            key: source.key,
            tenant: source.tenant,
            scopeKey: source.scopeKey,
            adapterType: source.adapterType,
            trustedHosts: [...source.trustedHosts],
            enabled: source.enabled,
            ttlSeconds: source.ttlSeconds,
            permissionStatus: source.permissionStatus,
            budget: source.budget,
          })
          .onConflictDoUpdate({
            target: [jobSources.key, jobSources.tenant, jobSources.scopeKey],
            set: {
              adapterType: sql`excluded.adapter_type`,
              trustedHosts: sql`excluded.trusted_hosts`,
              enabled: sql`excluded.enabled`,
              ttlSeconds: sql`excluded.ttl_seconds`,
              permissionStatus: sql`excluded.permission_status`,
              budget: sql`excluded.budget`,
            },
          });
      }

      for (const job of FIXTURE_JOBS) {
        await tx
          .insert(jobs)
          .values({
            id: job.id,
            primarySourceId: job.primarySourceId,
            canonicalUrl: job.canonicalUrl,
            title: job.title,
            company: job.company,
            descriptionText: job.descriptionText,
            stackTags: [...job.stackTags],
            contractType: job.contractType,
            workMode: job.workMode,
            seniority: job.seniority,
            country: job.country,
            location: job.location,
            eligibleCountries: [...job.eligibleCountries],
            salaryMin: job.salaryMin,
            salaryMax: job.salaryMax,
            currency: job.currency,
            salaryPeriod: job.salaryPeriod,
            publishedAt: job.publishedAt,
            expiresAt: job.expiresAt,
            isActive: job.isActive,
            contentHash: job.contentHash,
          })
          .onConflictDoUpdate({
            target: jobs.canonicalUrl,
            set: {
              title: sql`excluded.title`,
              company: sql`excluded.company`,
              descriptionText: sql`excluded.description_text`,
              stackTags: sql`excluded.stack_tags`,
              contractType: sql`excluded.contract_type`,
              workMode: sql`excluded.work_mode`,
              seniority: sql`excluded.seniority`,
              isActive: sql`excluded.is_active`,
              contentHash: sql`excluded.content_hash`,
            },
          });

        await tx
          .insert(jobSourceListings)
          .values({
            jobId: job.id,
            sourceId: job.primarySourceId,
            externalId: job.externalId,
            canonicalUrl: job.canonicalUrl,
            applicationUrl: job.canonicalUrl,
            attributionText: `Publicado originalmente via ${job.primarySourceId}`,
            attributionUrl: null,
            linkRelPolicy: "noopener_noreferrer",
            active: job.isActive,
          })
          .onConflictDoUpdate({
            target: [jobSourceListings.sourceId, jobSourceListings.externalId],
            set: {
              canonicalUrl: sql`excluded.canonical_url`,
              applicationUrl: sql`excluded.application_url`,
              attributionText: sql`excluded.attribution_text`,
              attributionUrl: sql`excluded.attribution_url`,
              linkRelPolicy: sql`excluded.link_rel_policy`,
              active: sql`excluded.active`,
            },
          });
      }
    });
  } finally {
    await ownerClient.query("RESET ROLE").catch(() => undefined);
    await ownerClient.end();
  }

  // Ações de usuário são protegidas por FORCE ROW LEVEL SECURITY: seed via radardev_app + app.user_id
  await appClient.connect();
  try {
    for (const action of FIXTURE_USER_JOB_ACTIONS) {
      await appClient.query("BEGIN");
      try {
        await appClient.query("SELECT set_config('app.user_id', $1, true)", [
          action.userId,
        ]);
        const appDb = drizzle(appClient);
        await appDb
          .insert(userJobActions)
          .values({
            userId: action.userId,
            jobId: action.jobId,
            savedAt: action.savedAt,
            applyClickedAt: action.applyClickedAt,
            applicationStatus: action.applicationStatus,
            notes: action.notes,
          })
          .onConflictDoNothing({
            target: [userJobActions.userId, userJobActions.jobId],
          });
        await appClient.query("COMMIT");
      } catch (err) {
        await appClient.query("ROLLBACK").catch(() => undefined);
        throw err;
      }
    }

    console.log(
      JSON.stringify({
        ok: true,
        action: "db:seed",
        target,
        database: identity.database,
        usersSeeded: FIXTURE_USERS.length,
        sourcesSeeded: FIXTURE_JOB_SOURCES.length,
        jobsSeeded: FIXTURE_JOBS.length,
        actionsSeeded: FIXTURE_USER_JOB_ACTIONS.length,
      })
    );
  } finally {
    await appClient.end();
  }
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.message : "Erro desconhecido em db:seed.";
  console.error(JSON.stringify({ ok: false, action: "db:seed", error: message }));
  process.exitCode = 1;
});
