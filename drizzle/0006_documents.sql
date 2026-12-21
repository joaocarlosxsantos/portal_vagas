CREATE TABLE "app"."documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"job_id" uuid,
	"kind" varchar(24) NOT NULL,
	"title" varchar(180) NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_kind_valid" CHECK ("app"."documents"."kind" IN ('resume', 'cover_letter')),
	CONSTRAINT "documents_title_len" CHECK (char_length(btrim("app"."documents"."title")) >= 1 AND char_length("app"."documents"."title") <= 180),
	CONSTRAINT "documents_content_max_len" CHECK (char_length("app"."documents"."content") <= 50000),
	CONSTRAINT "documents_version_positive" CHECK ("app"."documents"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."documents" ADD CONSTRAINT "documents_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "app"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "documents_user_job_kind_idx" ON "app"."documents" USING btree ("user_id","job_id","kind");

--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_documents_updated_at ON app.documents;--> statement-breakpoint
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON app.documents
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
REVOKE ALL ON TABLE app.documents FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.documents TO radardev_app;--> statement-breakpoint
ALTER TABLE app.documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.documents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS documents_owner_isolation ON app.documents;--> statement-breakpoint
CREATE POLICY documents_owner_isolation
  ON app.documents
  AS PERMISSIVE
  FOR ALL
  TO radardev_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
