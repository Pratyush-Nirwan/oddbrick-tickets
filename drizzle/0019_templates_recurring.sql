CREATE TABLE IF NOT EXISTS "ticket_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"title_template" text DEFAULT '' NOT NULL,
	"description_template" text DEFAULT '' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"labels" text[] DEFAULT '{}'::text[] NOT NULL,
	"subtasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_templates_board_idx" ON "ticket_templates" USING btree ("board_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recurring_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE CASCADE,
	"column_id" uuid NOT NULL REFERENCES "columns"("id") ON DELETE CASCADE,
	"template_id" uuid REFERENCES "ticket_templates"("id") ON DELETE SET NULL,
	"name" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"labels" text[] DEFAULT '{}'::text[] NOT NULL,
	"assignee_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"cadence" text NOT NULL,
	"interval_value" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recurring_tickets_due_idx" ON "recurring_tickets" USING btree ("enabled", "next_run_at");
