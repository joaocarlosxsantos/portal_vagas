CREATE SCHEMA IF NOT EXISTS "app";
--> statement-breakpoint
CREATE TYPE "app"."adapter_type" AS ENUM('http_json', 'http_html', 'github_issues');--> statement-breakpoint
CREATE TYPE "app"."application_status" AS ENUM('none', 'opened', 'applied', 'interview', 'offer', 'rejected', 'withdrawn', 'archived');--> statement-breakpoint
CREATE TYPE "app"."breaker_state" AS ENUM('closed', 'open', 'half_open');--> statement-breakpoint
CREATE TYPE "app"."contract_type" AS ENUM('pj', 'clt', 'freelance', 'other', 'unknown');--> statement-breakpoint
CREATE TYPE "app"."salary_period" AS ENUM('hour', 'month', 'year', 'unknown');--> statement-breakpoint
CREATE TYPE "app"."seniority_level" AS ENUM('intern', 'trainee', 'junior', 'mid', 'senior', 'lead', 'unknown');--> statement-breakpoint
CREATE TYPE "app"."sync_run_state" AS ENUM('queued', 'running', 'succeeded', 'partial', 'failed');--> statement-breakpoint
CREATE TYPE "app"."work_mode" AS ENUM('remote', 'hybrid', 'onsite', 'unknown');--> statement-breakpoint
CREATE TABLE "app"."ingest_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"batch_id" text NOT NULL,
	"nonce_hash" char(64) NOT NULL,
	"nonce_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retain_until" timestamp with time zone NOT NULL,
	"payload_hash" char(64) NOT NULL,
	"response_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "ingest_receipts_nonce_hash_unique" UNIQUE("nonce_hash"),
	CONSTRAINT "ingest_receipts_nonce_hash_hex" CHECK ("app"."ingest_receipts"."nonce_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ingest_receipts_payload_hash_hex" CHECK ("app"."ingest_receipts"."payload_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "app"."job_source_listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"canonical_url" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_source_listings_url_https" CHECK ("app"."job_source_listings"."canonical_url" ~ '^https://[^\s]+$')
);
--> statement-breakpoint
CREATE TABLE "app"."job_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" varchar(64) NOT NULL,
	"tenant" varchar(120) DEFAULT '' NOT NULL,
	"scope_key" varchar(120) DEFAULT 'default' NOT NULL,
	"adapter_type" "app"."adapter_type" NOT NULL,
	"trusted_hosts" text[] DEFAULT '{}'::text[] NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"ttl_seconds" integer DEFAULT 7200 NOT NULL,
	"permission_status" varchar(32) DEFAULT 'owner_approved' NOT NULL,
	"reviewed_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"next_refresh_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_version" bigint DEFAULT 0 NOT NULL,
	"lock_until" timestamp with time zone,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"breaker_state" "app"."breaker_state" DEFAULT 'closed' NOT NULL,
	"breaker_until" timestamp with time zone,
	"budget" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_sources_ttl_positive" CHECK ("app"."job_sources"."ttl_seconds" > 0),
	CONSTRAINT "job_sources_lease_version_nonneg" CHECK ("app"."job_sources"."lease_version" >= 0),
	CONSTRAINT "job_sources_failure_count_nonneg" CHECK ("app"."job_sources"."failure_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"primary_source_id" uuid NOT NULL,
	"canonical_url" text NOT NULL,
	"title" varchar(300) NOT NULL,
	"company" text,
	"description_text" text DEFAULT '' NOT NULL,
	"stack_tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"contract_type" "app"."contract_type" DEFAULT 'unknown' NOT NULL,
	"work_mode" "app"."work_mode" DEFAULT 'unknown' NOT NULL,
	"seniority" "app"."seniority_level" DEFAULT 'unknown' NOT NULL,
	"country" varchar(64),
	"location" text,
	"eligible_countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"salary_min" numeric(14, 2),
	"salary_max" numeric(14, 2),
	"currency" char(3),
	"salary_period" "app"."salary_period" DEFAULT 'unknown' NOT NULL,
	"published_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"content_hash" text NOT NULL,
	"extraction_evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_document" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('portuguese'::regconfig, coalesce(title, '') || ' ' || coalesce(company, '')), 'A') || setweight(to_tsvector('simple'::regconfig, coalesce(title, '') || ' ' || coalesce(company, '')), 'A') || setweight(to_tsvector('portuguese'::regconfig, coalesce(description_text, '')), 'B') || setweight(to_tsvector('simple'::regconfig, coalesce(description_text, '')), 'B')) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_canonical_url_unique" UNIQUE("canonical_url"),
	CONSTRAINT "jobs_canonical_url_https" CHECK ("app"."jobs"."canonical_url" ~ '^https://[^\s]+$'),
	CONSTRAINT "jobs_title_not_empty" CHECK (length(btrim("app"."jobs"."title")) > 0),
	CONSTRAINT "jobs_description_max_len" CHECK (char_length("app"."jobs"."description_text") <= 100000),
	CONSTRAINT "jobs_salary_min_nonneg" CHECK ("app"."jobs"."salary_min" IS NULL OR "app"."jobs"."salary_min" >= 0),
	CONSTRAINT "jobs_salary_max_nonneg" CHECK ("app"."jobs"."salary_max" IS NULL OR "app"."jobs"."salary_max" >= 0),
	CONSTRAINT "jobs_salary_range_valid" CHECK ("app"."jobs"."salary_min" IS NULL OR "app"."jobs"."salary_max" IS NULL OR "app"."jobs"."salary_min" <= "app"."jobs"."salary_max"),
	CONSTRAINT "jobs_salary_currency_period_chk" CHECK (("app"."jobs"."salary_min" IS NULL AND "app"."jobs"."salary_max" IS NULL) OR ("app"."jobs"."currency" IS NOT NULL AND "app"."jobs"."currency" ~ '^[A-Z]{3}$' AND "app"."jobs"."salary_period" <> 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "app"."rate_limit_buckets" (
	"bucket_type" text NOT NULL,
	"key_hash" char(64) NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY("bucket_type","key_hash","window_start"),
	CONSTRAINT "rate_limit_buckets_key_hash_hex" CHECK ("app"."rate_limit_buckets"."key_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "rate_limit_buckets_count_nonneg" CHECK ("app"."rate_limit_buckets"."count" >= 0),
	CONSTRAINT "rate_limit_buckets_expires_after_window" CHECK ("app"."rate_limit_buckets"."expires_at" > "app"."rate_limit_buckets"."window_start")
);
--> statement-breakpoint
CREATE TABLE "app"."sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" char(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "sessions_token_hash_hex" CHECK ("app"."sessions"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "sessions_expires_after_created" CHECK ("app"."sessions"."expires_at" > "app"."sessions"."created_at")
);
--> statement-breakpoint
CREATE TABLE "app"."sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"scope_key" text NOT NULL,
	"state" "app"."sync_run_state" DEFAULT 'queued' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"lease_version" bigint,
	"cursor" jsonb,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"fetched_count" integer DEFAULT 0 NOT NULL,
	"inserted_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"rejected_count" integer DEFAULT 0 NOT NULL,
	"error_code" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_runs_attempt_count_nonneg" CHECK ("app"."sync_runs"."attempt_count" >= 0),
	CONSTRAINT "sync_runs_fetched_count_nonneg" CHECK ("app"."sync_runs"."fetched_count" >= 0),
	CONSTRAINT "sync_runs_inserted_count_nonneg" CHECK ("app"."sync_runs"."inserted_count" >= 0),
	CONSTRAINT "sync_runs_updated_count_nonneg" CHECK ("app"."sync_runs"."updated_count" >= 0),
	CONSTRAINT "sync_runs_rejected_count_nonneg" CHECK ("app"."sync_runs"."rejected_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."user_job_actions" (
	"user_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"saved_at" timestamp with time zone,
	"apply_clicked_at" timestamp with time zone,
	"application_status" "app"."application_status" DEFAULT 'none' NOT NULL,
	"status_updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" varchar(500),
	"archived_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_job_actions_pkey" PRIMARY KEY("user_id","job_id")
);
--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"email_normalized" varchar(254) NOT NULL,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_normalized_unique" UNIQUE("email_normalized"),
	CONSTRAINT "users_name_not_empty" CHECK (length(btrim("app"."users"."name")) > 0),
	CONSTRAINT "users_email_normalized_chk" CHECK ("app"."users"."email_normalized" = lower(btrim("app"."users"."email_normalized")) AND position('@' in "app"."users"."email_normalized") > 1),
	CONSTRAINT "users_password_hash_not_empty" CHECK (length("app"."users"."password_hash") > 0)
);
--> statement-breakpoint
ALTER TABLE "app"."ingest_receipts" ADD CONSTRAINT "ingest_receipts_source_id_job_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "app"."job_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."ingest_receipts" ADD CONSTRAINT "ingest_receipts_run_id_sync_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "app"."sync_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "app"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_source_id_job_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "app"."job_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."jobs" ADD CONSTRAINT "jobs_primary_source_id_job_sources_id_fk" FOREIGN KEY ("primary_source_id") REFERENCES "app"."job_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sync_runs" ADD CONSTRAINT "sync_runs_source_id_job_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "app"."job_sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_job_actions" ADD CONSTRAINT "user_job_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_job_actions" ADD CONSTRAINT "user_job_actions_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "app"."jobs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ingest_receipts_source_run_batch_uidx" ON "app"."ingest_receipts" USING btree ("source_id","run_id","batch_id");--> statement-breakpoint
CREATE INDEX "ingest_receipts_retain_until_idx" ON "app"."ingest_receipts" USING btree ("retain_until");--> statement-breakpoint
CREATE INDEX "ingest_receipts_nonce_expires_at_idx" ON "app"."ingest_receipts" USING btree ("nonce_expires_at");--> statement-breakpoint
CREATE INDEX "ingest_receipts_source_id_idx" ON "app"."ingest_receipts" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "ingest_receipts_run_id_idx" ON "app"."ingest_receipts" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_source_listings_source_external_uidx" ON "app"."job_source_listings" USING btree ("source_id","external_id");--> statement-breakpoint
CREATE INDEX "job_source_listings_source_job_idx" ON "app"."job_source_listings" USING btree ("source_id","job_id");--> statement-breakpoint
CREATE INDEX "job_source_listings_job_id_idx" ON "app"."job_source_listings" USING btree ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_sources_key_tenant_scope_uidx" ON "app"."job_sources" USING btree ("key","tenant","scope_key");--> statement-breakpoint
CREATE INDEX "job_sources_next_refresh_enabled_idx" ON "app"."job_sources" USING btree ("next_refresh_at") WHERE "app"."job_sources"."enabled" = true;--> statement-breakpoint
CREATE INDEX "jobs_search_document_gin_idx" ON "app"."jobs" USING gin ("search_document");--> statement-breakpoint
CREATE INDEX "jobs_stack_tags_gin_idx" ON "app"."jobs" USING gin ("stack_tags");--> statement-breakpoint
CREATE INDEX "jobs_active_published_idx" ON "app"."jobs" USING btree ("published_at" DESC NULLS LAST,"id" DESC) WHERE "app"."jobs"."is_active" = true;--> statement-breakpoint
CREATE INDEX "jobs_active_contract_published_idx" ON "app"."jobs" USING btree ("contract_type","published_at" DESC NULLS LAST,"id" DESC) WHERE "app"."jobs"."is_active" = true;--> statement-breakpoint
CREATE INDEX "jobs_active_work_mode_published_idx" ON "app"."jobs" USING btree ("work_mode","published_at" DESC NULLS LAST,"id" DESC) WHERE "app"."jobs"."is_active" = true;--> statement-breakpoint
CREATE INDEX "jobs_active_seniority_published_idx" ON "app"."jobs" USING btree ("seniority","published_at" DESC NULLS LAST,"id" DESC) WHERE "app"."jobs"."is_active" = true;--> statement-breakpoint
CREATE INDEX "jobs_primary_source_id_idx" ON "app"."jobs" USING btree ("primary_source_id");--> statement-breakpoint
CREATE INDEX "rate_limit_buckets_expires_at_idx" ON "app"."rate_limit_buckets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "app"."sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_expires_at_idx" ON "app"."sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sync_runs_active_source_scope_uidx" ON "app"."sync_runs" USING btree ("source_id","scope_key") WHERE "app"."sync_runs"."state" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "sync_runs_state_next_attempt_idx" ON "app"."sync_runs" USING btree ("state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "user_job_actions_user_status_updated_idx" ON "app"."user_job_actions" USING btree ("user_id","status_updated_at" DESC,"job_id" DESC);--> statement-breakpoint
CREATE INDEX "user_job_actions_user_app_status_updated_idx" ON "app"."user_job_actions" USING btree ("user_id","application_status","status_updated_at" DESC,"job_id" DESC);--> statement-breakpoint
CREATE INDEX "user_job_actions_job_id_idx" ON "app"."user_job_actions" USING btree ("job_id");