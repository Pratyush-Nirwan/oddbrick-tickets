WITH earliest_moves AS (
  SELECT DISTINCT ON (ticket_id)
    ticket_id,
    details->>'fromColumnId' AS initial_col_id,
    details->>'fromColumnName' AS initial_col_name
  FROM "ticket_activities"
  WHERE action = 'ticket.moved'
    AND details ? 'fromColumnId'
  ORDER BY ticket_id, created_at ASC
)
INSERT INTO "ticket_activities" ("ticket_id", "actor_id", "action", "details", "created_at")
SELECT
  t.id,
  t.reporter_id,
  'ticket.created',
  jsonb_build_object(
    'schemaVersion', 1,
    'key', t.key,
    'title', t.title,
    'columnId', COALESCE(em.initial_col_id, t.column_id::text),
    'columnName', COALESCE(em.initial_col_name, c.name, ''),
    'priority', t.priority,
    'source', 'backfill',
    'synthetic', true
  ),
  t.created_at
FROM "tickets" t
LEFT JOIN earliest_moves em ON em.ticket_id = t.id
LEFT JOIN "columns" c ON c.id = t.column_id
WHERE NOT EXISTS (
  SELECT 1
  FROM "ticket_activities" ta
  WHERE ta.ticket_id = t.id
    AND ta.action = 'ticket.created'
);
