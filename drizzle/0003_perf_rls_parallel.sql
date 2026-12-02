CREATE INDEX "job_source_listings_active_job_source_idx" ON "app"."job_source_listings" USING btree ("job_id","source_id") WHERE "app"."job_source_listings"."active" = true;--> statement-breakpoint
ALTER FUNCTION "app"."current_user_id"() PARALLEL SAFE;
