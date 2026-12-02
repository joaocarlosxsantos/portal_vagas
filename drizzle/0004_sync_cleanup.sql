ALTER TABLE "app"."job_source_listings" ADD COLUMN "missed_scans" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."job_source_listings" ADD CONSTRAINT "job_source_listings_missed_scans_nonneg" CHECK ("app"."job_source_listings"."missed_scans" >= 0);--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."cleanup_sync_retention"(
  p_retention_days integer DEFAULT 30,
  p_bucket_grace_hours integer DEFAULT 24
)
RETURNS TABLE (
  deleted_receipts integer,
  deleted_runs integer,
  deleted_buckets integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
DECLARE
  v_retention_days integer := GREATEST(COALESCE(p_retention_days, 30), 30);
  v_bucket_hours integer := GREATEST(COALESCE(p_bucket_grace_hours, 24), 24);
  v_deleted_receipts integer := 0;
  v_deleted_runs integer := 0;
  v_deleted_buckets integer := 0;
BEGIN
  DELETE FROM app.ingest_receipts
  WHERE retain_until < clock_timestamp()
    AND created_at < clock_timestamp() - make_interval(days => v_retention_days);
  GET DIAGNOSTICS v_deleted_receipts = ROW_COUNT;

  DELETE FROM app.sync_runs r
  WHERE r.state IN ('succeeded', 'partial', 'failed')
    AND COALESCE(r.finished_at, r.updated_at) < clock_timestamp() - make_interval(days => v_retention_days)
    AND NOT EXISTS (
      SELECT 1
      FROM app.ingest_receipts ir
      WHERE ir.run_id = r.id
    );
  GET DIAGNOSTICS v_deleted_runs = ROW_COUNT;

  DELETE FROM app.rate_limit_buckets
  WHERE bucket_type NOT IN ('hash_slot', 'sync_slot')
    AND expires_at < clock_timestamp() - make_interval(hours => v_bucket_hours);
  GET DIAGNOSTICS v_deleted_buckets = ROW_COUNT;

  RETURN QUERY SELECT v_deleted_receipts, v_deleted_runs, v_deleted_buckets;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."cleanup_sync_retention"(integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."cleanup_sync_retention"(integer, integer) TO radardev_sync;