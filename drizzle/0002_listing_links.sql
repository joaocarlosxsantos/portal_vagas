ALTER TABLE "app"."job_source_listings" ADD COLUMN "application_url" text;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD COLUMN "attribution_text" varchar(120);--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD COLUMN "attribution_url" text;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD COLUMN "link_rel_policy" varchar(32) DEFAULT 'noopener_noreferrer' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_application_url_https" CHECK ("app"."job_source_listings"."application_url" IS NULL OR "app"."job_source_listings"."application_url" ~ '^https://[^\s]+$');--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_attribution_url_https" CHECK ("app"."job_source_listings"."attribution_url" IS NULL OR "app"."job_source_listings"."attribution_url" ~ '^https://[^\s]+$');--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_rel_policy_chk" CHECK ("app"."job_source_listings"."link_rel_policy" IN ('noopener_noreferrer', 'noopener_noreferrer_nofollow'));--> statement-breakpoint
UPDATE "app"."job_source_listings" SET "application_url" = "canonical_url" WHERE "application_url" IS NULL AND "canonical_url" ~ '^https://[^\s]+$';
