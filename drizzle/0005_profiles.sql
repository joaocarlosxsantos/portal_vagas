CREATE TABLE "app"."profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"headline" varchar(160) DEFAULT '' NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"location" varchar(120) DEFAULT '' NOT NULL,
	"links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"languages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"experiences" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"education" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"projects" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"certifications" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "profiles_headline_max_len" CHECK (char_length("app"."profiles"."headline") <= 160),
	CONSTRAINT "profiles_summary_max_len" CHECK (char_length("app"."profiles"."summary") <= 4000),
	CONSTRAINT "profiles_location_max_len" CHECK (char_length("app"."profiles"."location") <= 120),
	CONSTRAINT "profiles_links_is_object" CHECK (jsonb_typeof("app"."profiles"."links") = 'object'),
	CONSTRAINT "profiles_skills_is_array" CHECK (jsonb_typeof("app"."profiles"."skills") = 'array'),
	CONSTRAINT "profiles_languages_is_array" CHECK (jsonb_typeof("app"."profiles"."languages") = 'array'),
	CONSTRAINT "profiles_experiences_is_array" CHECK (jsonb_typeof("app"."profiles"."experiences") = 'array'),
	CONSTRAINT "profiles_education_is_array" CHECK (jsonb_typeof("app"."profiles"."education") = 'array'),
	CONSTRAINT "profiles_projects_is_array" CHECK (jsonb_typeof("app"."profiles"."projects") = 'array'),
	CONSTRAINT "profiles_certifications_is_array" CHECK (jsonb_typeof("app"."profiles"."certifications") = 'array')
);
--> statement-breakpoint
ALTER TABLE "app"."profiles" ADD CONSTRAINT "profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON app.profiles;--> statement-breakpoint
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON app.profiles
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
REVOKE ALL ON TABLE app.profiles FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON app.profiles TO radardev_app;--> statement-breakpoint
ALTER TABLE app.profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.profiles FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS profiles_owner_isolation ON app.profiles;--> statement-breakpoint
CREATE POLICY profiles_owner_isolation
  ON app.profiles
  AS PERMISSIVE
  FOR ALL
  TO radardev_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());
