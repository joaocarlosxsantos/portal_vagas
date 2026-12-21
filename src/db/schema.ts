import { sql, type SQL } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  APPLICATION_STATUSES,
  CONTRACT_TYPES,
  SALARY_PERIODS,
  SENIORITY_LEVELS,
  WORK_MODES,
} from "./contracts.ts";
import type {
  ProfileCertification,
  ProfileEducation,
  ProfileExperience,
  ProfileLanguage,
  ProfileLinks,
  ProfileProject,
  ProfileSkill,
} from "../services/profile/schemas.ts";
import type { DocumentKind } from "../services/documents/schemas.ts";
import type { AiProvider } from "../services/ai/schemas.ts";

export const appSchema = pgSchema("app");

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const contractTypeEnum = appSchema.enum("contract_type", CONTRACT_TYPES);
export const workModeEnum = appSchema.enum("work_mode", WORK_MODES);
export const seniorityLevelEnum = appSchema.enum(
  "seniority_level",
  SENIORITY_LEVELS
);
export const salaryPeriodEnum = appSchema.enum("salary_period", SALARY_PERIODS);
export const applicationStatusEnum = appSchema.enum(
  "application_status",
  APPLICATION_STATUSES
);

export const adapterTypeEnum = appSchema.enum("adapter_type", [
  "http_json",
  "http_html",
  "github_issues",
]);

export const breakerStateEnum = appSchema.enum("breaker_state", [
  "closed",
  "open",
  "half_open",
]);

export const syncRunStateEnum = appSchema.enum("sync_run_state", [
  "queued",
  "running",
  "succeeded",
  "partial",
  "failed",
]);

export const users = appSchema.table(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    emailNormalized: varchar("email_normalized", { length: 254 })
      .notNull()
      .unique(),
    passwordHash: text("password_hash").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("users_name_not_empty", sql`length(btrim(${table.name})) > 0`),
    check(
      "users_email_normalized_chk",
      sql`${table.emailNormalized} = lower(btrim(${table.emailNormalized})) AND position('@' in ${table.emailNormalized}) > 1`
    ),
    check("users_password_hash_not_empty", sql`length(${table.passwordHash}) > 0`),
  ]
);

export const jobSources = appSchema.table(
  "job_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    key: varchar("key", { length: 64 }).notNull(),
    tenant: varchar("tenant", { length: 120 }).notNull().default(""),
    scopeKey: varchar("scope_key", { length: 120 }).notNull().default("default"),
    adapterType: adapterTypeEnum("adapter_type").notNull(),
    trustedHosts: text("trusted_hosts")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    enabled: boolean("enabled").notNull().default(false),
    ttlSeconds: integer("ttl_seconds").notNull().default(7200),
    permissionStatus: varchar("permission_status", { length: 32 })
      .notNull()
      .default("owner_approved"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    nextRefreshAt: timestamp("next_refresh_at", { withTimezone: true }),
    leaseToken: uuid("lease_token"),
    leaseVersion: bigint("lease_version", { mode: "number" })
      .notNull()
      .default(0),
    lockUntil: timestamp("lock_until", { withTimezone: true }),
    failureCount: integer("failure_count").notNull().default(0),
    breakerState: breakerStateEnum("breaker_state").notNull().default("closed"),
    breakerUntil: timestamp("breaker_until", { withTimezone: true }),
    budget: jsonb("budget")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("job_sources_key_tenant_scope_uidx").on(
      table.key,
      table.tenant,
      table.scopeKey
    ),
    index("job_sources_next_refresh_enabled_idx")
      .on(table.nextRefreshAt)
      .where(sql`${table.enabled} = true`),
    check("job_sources_ttl_positive", sql`${table.ttlSeconds} > 0`),
    check("job_sources_lease_version_nonneg", sql`${table.leaseVersion} >= 0`),
    check("job_sources_failure_count_nonneg", sql`${table.failureCount} >= 0`),
  ]
);

export const jobs = appSchema.table(
  "jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    primarySourceId: uuid("primary_source_id")
      .notNull()
      .references(() => jobSources.id, { onDelete: "restrict" }),
    canonicalUrl: text("canonical_url").notNull().unique(),
    title: varchar("title", { length: 300 }).notNull(),
    company: text("company"),
    descriptionText: text("description_text").notNull().default(""),
    stackTags: text("stack_tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    contractType: contractTypeEnum("contract_type").notNull().default("unknown"),
    workMode: workModeEnum("work_mode").notNull().default("unknown"),
    seniority: seniorityLevelEnum("seniority").notNull().default("unknown"),
    country: varchar("country", { length: 64 }),
    location: text("location"),
    eligibleCountries: text("eligible_countries")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    salaryMin: numeric("salary_min", { precision: 14, scale: 2 }),
    salaryMax: numeric("salary_max", { precision: 14, scale: 2 }),
    currency: char("currency", { length: 3 }),
    salaryPeriod: salaryPeriodEnum("salary_period").notNull().default("unknown"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    contentHash: text("content_hash").notNull(),
    extractionEvidence: jsonb("extraction_evidence")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    searchDocument: tsvector("search_document").generatedAlwaysAs(
      (): SQL =>
        sql`setweight(to_tsvector('portuguese'::regconfig, coalesce(title, '') || ' ' || coalesce(company, '')), 'A') || setweight(to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(company, '')), 'A') || setweight(to_tsvector('portuguese'::regconfig, coalesce(description_text, '')), 'B') || setweight(to_tsvector('simple'::regconfig, coalesce(description_text, '')), 'B')`
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("jobs_search_document_gin_idx").using("gin", table.searchDocument),
    index("jobs_stack_tags_gin_idx").using("gin", table.stackTags),
    index("jobs_active_published_idx")
      .on(sql`${table.publishedAt} DESC NULLS LAST`, sql`${table.id} DESC`)
      .where(sql`${table.isActive} = true`),
    index("jobs_active_contract_published_idx")
      .on(
        table.contractType,
        sql`${table.publishedAt} DESC NULLS LAST`,
        sql`${table.id} DESC`
      )
      .where(sql`${table.isActive} = true`),
    index("jobs_active_work_mode_published_idx")
      .on(
        table.workMode,
        sql`${table.publishedAt} DESC NULLS LAST`,
        sql`${table.id} DESC`
      )
      .where(sql`${table.isActive} = true`),
    index("jobs_active_seniority_published_idx")
      .on(
        table.seniority,
        sql`${table.publishedAt} DESC NULLS LAST`,
        sql`${table.id} DESC`
      )
      .where(sql`${table.isActive} = true`),
    index("jobs_primary_source_id_idx").on(table.primarySourceId),
    check("jobs_canonical_url_https", sql`${table.canonicalUrl} ~ '^https://[^\\s]+$'`),
    check("jobs_title_not_empty", sql`length(btrim(${table.title})) > 0`),
    check("jobs_description_max_len", sql`char_length(${table.descriptionText}) <= 100000`),
    check("jobs_salary_min_nonneg", sql`${table.salaryMin} IS NULL OR ${table.salaryMin} >= 0`),
    check("jobs_salary_max_nonneg", sql`${table.salaryMax} IS NULL OR ${table.salaryMax} >= 0`),
    check(
      "jobs_salary_range_valid",
      sql`${table.salaryMin} IS NULL OR ${table.salaryMax} IS NULL OR ${table.salaryMin} <= ${table.salaryMax}`
    ),
    check(
      "jobs_salary_currency_period_chk",
      sql`(${table.salaryMin} IS NULL AND ${table.salaryMax} IS NULL) OR (${table.currency} IS NOT NULL AND ${table.currency} ~ '^[A-Z]{3}$' AND ${table.salaryPeriod} <> 'unknown')`
    ),
  ]
);

export const sessions = appSchema.table(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: char("token_hash", { length: 64 }).notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
    check("sessions_token_hash_hex", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("sessions_expires_after_created", sql`${table.expiresAt} > ${table.createdAt}`),
  ]
);

export const jobSourceListings = appSchema.table(
  "job_source_listings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => jobSources.id, { onDelete: "restrict" }),
    externalId: text("external_id").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    applicationUrl: text("application_url"),
    attributionText: varchar("attribution_text", { length: 120 }),
    attributionUrl: text("attribution_url"),
    linkRelPolicy: varchar("link_rel_policy", { length: 32 })
      .notNull()
      .default("noopener_noreferrer"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    missedScans: integer("missed_scans").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("job_source_listings_source_external_uidx").on(
      table.sourceId,
      table.externalId
    ),
    index("job_source_listings_source_job_idx").on(table.sourceId, table.jobId),
    index("job_source_listings_job_id_idx").on(table.jobId),
    index("job_source_listings_active_job_source_idx")
      .on(table.jobId, table.sourceId)
      .where(sql`${table.active} = true`),
    check(
      "job_source_listings_url_https",
      sql`${table.canonicalUrl} ~ '^https://[^\\s]+$'`
    ),
    check(
      "job_source_listings_application_url_https",
      sql`${table.applicationUrl} IS NULL OR ${table.applicationUrl} ~ '^https://[^\\s]+$'`
    ),
    check(
      "job_source_listings_attribution_url_https",
      sql`${table.attributionUrl} IS NULL OR ${table.attributionUrl} ~ '^https://[^\\s]+$'`
    ),
    check(
      "job_source_listings_rel_policy_chk",
      sql`${table.linkRelPolicy} IN ('noopener_noreferrer', 'noopener_noreferrer_nofollow')`
    ),
    check(
      "job_source_listings_missed_scans_nonneg",
      sql`${table.missedScans} >= 0`
    ),
  ]
);

export const syncRuns = appSchema.table(
  "sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => jobSources.id, { onDelete: "restrict" }),
    scopeKey: text("scope_key").notNull(),
    state: syncRunStateEnum("state").notNull().default("queued"),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    leaseVersion: bigint("lease_version", { mode: "number" }),
    cursor: jsonb("cursor").$type<Record<string, unknown>>(),
    attemptCount: integer("attempt_count").notNull().default(0),
    fetchedCount: integer("fetched_count").notNull().default(0),
    insertedCount: integer("inserted_count").notNull().default(0),
    updatedCount: integer("updated_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    errorCode: varchar("error_code", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("sync_runs_active_source_scope_uidx")
      .on(table.sourceId, table.scopeKey)
      .where(sql`${table.state} IN ('queued', 'running')`),
    index("sync_runs_state_next_attempt_idx").on(
      table.state,
      table.nextAttemptAt
    ),
    check("sync_runs_attempt_count_nonneg", sql`${table.attemptCount} >= 0`),
    check("sync_runs_fetched_count_nonneg", sql`${table.fetchedCount} >= 0`),
    check("sync_runs_inserted_count_nonneg", sql`${table.insertedCount} >= 0`),
    check("sync_runs_updated_count_nonneg", sql`${table.updatedCount} >= 0`),
    check("sync_runs_rejected_count_nonneg", sql`${table.rejectedCount} >= 0`),
  ]
);

export const userJobActions = appSchema.table(
  "user_job_actions",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    savedAt: timestamp("saved_at", { withTimezone: true }),
    applyClickedAt: timestamp("apply_clicked_at", { withTimezone: true }),
    applicationStatus: applicationStatusEnum("application_status")
      .notNull()
      .default("none"),
    statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    notes: varchar("notes", { length: 500 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "user_job_actions_pkey",
      columns: [table.userId, table.jobId],
    }),
    index("user_job_actions_user_status_updated_idx").on(
      table.userId,
      sql`${table.statusUpdatedAt} DESC`,
      sql`${table.jobId} DESC`
    ),
    index("user_job_actions_user_app_status_updated_idx").on(
      table.userId,
      table.applicationStatus,
      sql`${table.statusUpdatedAt} DESC`,
      sql`${table.jobId} DESC`
    ),
    index("user_job_actions_job_id_idx").on(table.jobId),
  ]
);

export const rateLimitBuckets = appSchema.table(
  "rate_limit_buckets",
  {
    bucketType: text("bucket_type").notNull(),
    keyHash: char("key_hash", { length: 64 }).notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({
      name: "rate_limit_buckets_pkey",
      columns: [table.bucketType, table.keyHash, table.windowStart],
    }),
    index("rate_limit_buckets_expires_at_idx").on(table.expiresAt),
    check("rate_limit_buckets_key_hash_hex", sql`${table.keyHash} ~ '^[0-9a-f]{64}$'`),
    check("rate_limit_buckets_count_nonneg", sql`${table.count} >= 0`),
    check(
      "rate_limit_buckets_expires_after_window",
      sql`${table.expiresAt} > ${table.windowStart}`
    ),
  ]
);

export const ingestReceipts = appSchema.table(
  "ingest_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => jobSources.id, { onDelete: "restrict" }),
    runId: uuid("run_id")
      .notNull()
      .references(() => syncRuns.id, { onDelete: "restrict" }),
    batchId: text("batch_id").notNull(),
    nonceHash: char("nonce_hash", { length: 64 }).notNull().unique(),
    nonceExpiresAt: timestamp("nonce_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
    payloadHash: char("payload_hash", { length: 64 }).notNull(),
    responseSummary: jsonb("response_summary")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [
    uniqueIndex("ingest_receipts_source_run_batch_uidx").on(
      table.sourceId,
      table.runId,
      table.batchId
    ),
    index("ingest_receipts_retain_until_idx").on(table.retainUntil),
    index("ingest_receipts_nonce_expires_at_idx").on(table.nonceExpiresAt),
    index("ingest_receipts_source_id_idx").on(table.sourceId),
    index("ingest_receipts_run_id_idx").on(table.runId),
    check("ingest_receipts_nonce_hash_hex", sql`${table.nonceHash} ~ '^[0-9a-f]{64}$'`),
    check("ingest_receipts_payload_hash_hex", sql`${table.payloadHash} ~ '^[0-9a-f]{64}$'`),
  ]
);

export const profiles = appSchema.table(
  "profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    headline: varchar("headline", { length: 160 }).notNull().default(""),
    summary: text("summary").notNull().default(""),
    location: varchar("location", { length: 120 }).notNull().default(""),
    links: jsonb("links")
      .$type<ProfileLinks>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    skills: jsonb("skills")
      .$type<ProfileSkill[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    languages: jsonb("languages")
      .$type<ProfileLanguage[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    experiences: jsonb("experiences")
      .$type<ProfileExperience[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    education: jsonb("education")
      .$type<ProfileEducation[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    projects: jsonb("projects")
      .$type<ProfileProject[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    certifications: jsonb("certifications")
      .$type<ProfileCertification[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("profiles_headline_max_len", sql`char_length(${table.headline}) <= 160`),
    check("profiles_summary_max_len", sql`char_length(${table.summary}) <= 4000`),
    check("profiles_location_max_len", sql`char_length(${table.location}) <= 120`),
    check("profiles_links_is_object", sql`jsonb_typeof(${table.links}) = 'object'`),
    check("profiles_skills_is_array", sql`jsonb_typeof(${table.skills}) = 'array'`),
    check("profiles_languages_is_array", sql`jsonb_typeof(${table.languages}) = 'array'`),
    check("profiles_experiences_is_array", sql`jsonb_typeof(${table.experiences}) = 'array'`),
    check("profiles_education_is_array", sql`jsonb_typeof(${table.education}) = 'array'`),
    check("profiles_projects_is_array", sql`jsonb_typeof(${table.projects}) = 'array'`),
    check("profiles_certifications_is_array", sql`jsonb_typeof(${table.certifications}) = 'array'`),
  ]
);

export const documents = appSchema.table(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    kind: varchar("kind", { length: 24 }).$type<DocumentKind>().notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    content: text("content").notNull().default(""),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("documents_user_job_kind_idx").on(table.userId, table.jobId, table.kind),
    check("documents_kind_valid", sql`${table.kind} IN ('resume', 'cover_letter')`),
    check(
      "documents_title_len",
      sql`char_length(btrim(${table.title})) >= 1 AND char_length(${table.title}) <= 180`
    ),
    check("documents_content_max_len", sql`char_length(${table.content}) <= 50000`),
    check("documents_version_positive", sql`${table.version} >= 1`),
  ]
);

export const userAiCredentials = appSchema.table(
  "user_ai_credentials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 32 }).$type<AiProvider>().notNull(),
    encryptedKey: text("encrypted_key").notNull(),
    keyLast4: char("key_last4", { length: 4 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("user_ai_credentials_user_provider_uidx").on(
      table.userId,
      table.provider
    ),
    check(
      "user_ai_credentials_provider_valid",
      sql`${table.provider} IN ('openai', 'anthropic')`
    ),
    check(
      "user_ai_credentials_encrypted_key_not_empty",
      sql`char_length(${table.encryptedKey}) >= 20`
    ),
    check(
      "user_ai_credentials_key_last4_len",
      sql`char_length(btrim(${table.keyLast4})) = 4`
    ),
  ]
);
