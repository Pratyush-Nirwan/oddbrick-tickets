ALTER TABLE "columns" ADD COLUMN IF NOT EXISTS "category" text;
--> statement-breakpoint
WITH ranked AS (
  SELECT
    id,
    name,
    ROW_NUMBER() OVER (PARTITION BY board_id ORDER BY position ASC, created_at ASC) AS rn,
    COUNT(*) OVER (PARTITION BY board_id) AS total_cnt
  FROM "columns"
)
UPDATE "columns" c
SET "category" = CASE
  WHEN lower(regexp_replace(c.name, '[-_\s]+', ' ', 'g')) ~ '\m(done|closed|complete|completed|released|shipped)\M'
    OR (r.total_cnt > 1 AND r.rn = r.total_cnt)
    THEN 'done'
  WHEN lower(regexp_replace(c.name, '[-_\s]+', ' ', 'g')) ~ '\m(backlog|todo|to do|triage|new)\M'
    OR r.rn = 1
    THEN 'todo'
  ELSE 'active'
END
FROM ranked r
WHERE c.id = r.id AND c."category" IS NULL;
--> statement-breakpoint
ALTER TABLE "columns" ALTER COLUMN "category" SET DEFAULT 'active';
--> statement-breakpoint
ALTER TABLE "columns" ALTER COLUMN "category" SET NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'columns_category_check') THEN
    ALTER TABLE "columns" ADD CONSTRAINT "columns_category_check" CHECK ("category" IN ('todo', 'active', 'done'));
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_board_archived_idx" ON "tickets" ("board_id", "archived_at", "column_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickets_assignee_due_idx" ON "tickets" ("assignee_id", "archived_at", "due_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_activities_action_created_idx" ON "ticket_activities" ("action", "created_at");
