CREATE TABLE IF NOT EXISTS "ticket_dependencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"blocker_ticket_id" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
	"blocked_ticket_id" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_dependencies_no_self" CHECK ("blocker_ticket_id" <> "blocked_ticket_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ticket_dependencies_pair_uidx" ON "ticket_dependencies" USING btree ("blocker_ticket_id", "blocked_ticket_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_dependencies_blocker_idx" ON "ticket_dependencies" USING btree ("blocker_ticket_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_dependencies_blocked_idx" ON "ticket_dependencies" USING btree ("blocked_ticket_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ticket_subtasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL REFERENCES "tickets"("id") ON DELETE CASCADE,
	"title" text NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_subtasks_ticket_pos_idx" ON "ticket_subtasks" USING btree ("ticket_id", "position");
