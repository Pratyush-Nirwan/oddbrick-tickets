CREATE TABLE IF NOT EXISTS "inbound_git_webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL REFERENCES "orgs"("id") ON DELETE CASCADE,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_iv" text NOT NULL,
	"secret_auth_tag" text NOT NULL,
	"secret_key_version" integer DEFAULT 1 NOT NULL,
	"auto_transition" boolean DEFAULT false NOT NULL,
	"review_column_id" uuid REFERENCES "columns"("id") ON DELETE SET NULL,
	"done_column_id" uuid REFERENCES "columns"("id") ON DELETE SET NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbound_git_webhooks_org_provider_idx" ON "inbound_git_webhooks" USING btree ("org_id", "provider", "enabled");

