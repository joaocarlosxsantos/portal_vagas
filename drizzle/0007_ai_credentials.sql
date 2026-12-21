CREATE TABLE "app"."user_ai_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" varchar(32) NOT NULL,
	"encrypted_key" text NOT NULL,
	"key_last4" char(4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_ai_credentials_provider_valid" CHECK ("app"."user_ai_credentials"."provider" IN ('openai', 'anthropic')),
	CONSTRAINT "user_ai_credentials_encrypted_key_not_empty" CHECK (char_length("app"."user_ai_credentials"."encrypted_key") >= 20),
	CONSTRAINT "user_ai_credentials_key_last4_len" CHECK (char_length(btrim("app"."user_ai_credentials"."key_last4")) = 4)
);
--> statement-breakpoint
ALTER TABLE "app"."user_ai_credentials" ADD CONSTRAINT "user_ai_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "user_ai_credentials_user_provider_uidx" ON "app"."user_ai_credentials" USING btree ("user_id","provider");

--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_user_ai_credentials_updated_at ON app.user_ai_credentials;--> statement-breakpoint
CREATE TRIGGER trg_user_ai_credentials_updated_at
  BEFORE UPDATE ON app.user_ai_credentials
  FOR EACH ROW
  EXECUTE FUNCTION app.touch_updated_at();
--> statement-breakpoint
REVOKE ALL ON TABLE app.user_ai_credentials FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE app.user_ai_credentials TO radardev_app;--> statement-breakpoint
ALTER TABLE app.user_ai_credentials ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app.user_ai_credentials FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_ai_credentials_owner_isolation ON app.user_ai_credentials;--> statement-breakpoint
CREATE POLICY user_ai_credentials_owner_isolation
  ON app.user_ai_credentials
  AS PERMISSIVE
  FOR ALL
  TO radardev_app
  USING (user_id = app.current_user_id())
  WITH CHECK (user_id = app.current_user_id());