CREATE TABLE IF NOT EXISTS "backup_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid REFERENCES "orgs"("id") ON DELETE SET NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"size_bytes" bigint,
	"checksum_sha256" text,
	"storage_path" text,
	"verified_at" timestamp with time zone,
	"error_message" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "backup_jobs_created_idx" ON "backup_jobs" USING btree ("created_at" DESC);
