-- ──────────────────────────────────────────────────────────────────
-- 255 — where an old tool register goes when the store starts afresh
-- ──────────────────────────────────────────────────────────────────
-- Daksh, 29 Dec 2026: "make whole things to zero. means keep item in
-- list but count should be zero. even register should also show zero."
--
-- Stock, men's hands and the register are all the SAME rows
-- (cnc_tool_movements + cnc_tool_usage), so an empty register means the
-- rows have to leave those tables. They come here instead of being
-- deleted: one jsonb per row, exactly as it was.
--
-- Nothing in the app reads this table. RLS on, no policies: service
-- role only.
--
-- To put a batch back (movements first, then usage):
--   insert into cnc_tool_movements
--   select (jsonb_populate_record(null::cnc_tool_movements, row_data)).*
--     from cnc_tool_archive
--    where batch = '2026-12-29 fresh start'
--      and source_table = 'cnc_tool_movements';
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS cnc_tool_archive (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch        text NOT NULL,
  source_table text NOT NULL CHECK (source_table IN ('cnc_tool_movements','cnc_tool_usage')),
  row_id       uuid NOT NULL,
  row_data     jsonb NOT NULL,
  archived_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, row_id)
);
ALTER TABLE cnc_tool_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cnc_tool_archive FROM anon, authenticated;
