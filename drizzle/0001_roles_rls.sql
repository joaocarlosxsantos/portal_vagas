CREATE OR REPLACE FUNCTION app.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = clock_timestamp();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_users_updated_at ON app.users;--> statement-breakpoint
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON app.users
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_job_sources_updated_at ON app.job_sources;--> statement-breakpoint
CREATE TRIGGER trg_job_sources_updated_at
  BEFORE UPDATE ON app.job_sources
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_jobs_updated_at ON app.jobs;--> statement-breakpoint
CREATE TRIGGER trg_jobs_updated_at
  BEFORE UPDATE ON app.jobs
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_job_source_listings_updated_at ON app.job_source_listings;--> statement-breakpoint
CREATE TRIGGER trg_job_source_listings_updated_at
  BEFORE UPDATE ON app.job_source_listings
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_sync_runs_updated_at ON app.sync_runs;--> statement-breakpoint
CREATE TRIGGER trg_sync_runs_updated_at
  BEFORE UPDATE ON app.sync_runs
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_user_job_actions_updated_at ON app.user_job_actions;--> statement-breakpoint
CREATE TRIGGER trg_user_job_actions_updated_at
  BEFORE UPDATE ON app.user_job_actions
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, app
AS $$
  SELECT NULLIF(pg_catalog.current_setting('app.user_id', true), '')::uuid;
$$;
--> statement-breakpoint
REVOKE ALL ON SCHEMA app FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO radardev_app, radardev_sync;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.current_user_id() TO radardev_app;--> statement-breakpoint
-- Grants mínimos para runtime da aplicação (sem sync_runs/ingest_receipts, sem ALTER/DROP/TRUNCATE)
GRANT SELECT ON app.jobs, app.job_sources, app.job_source_listings TO radardev_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.users, app.sessions, app.user_job_actions, app.rate_limit_buckets TO radardev_app;--> statement-breakpoint
-- Grants mínimos para pipeline de sincronização (sem acesso a users/sessions/user_job_actions)
GRANT SELECT, INSERT, UPDATE ON app.job_sources, app.jobs, app.job_source_listings, app.sync_runs, app.ingest_receipts TO radardev_sync;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.rate_limit_buckets TO radardev_sync;--> statement-breakpoint
ALTER TABLE app.user_job_actions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.user_job_actions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_job_actions_owner_isolation ON app.user_job_actions;--> statement-breakpoint
CREATE POLICY user_job_actions_owner_isolation
  ON app.user_job_actions
  AS PERMISSIVE
  FOR ALL
  TO radardev_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
