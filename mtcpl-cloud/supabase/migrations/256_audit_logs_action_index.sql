-- 256 — audit_logs by action, newest first.
--
-- The table had only its primary key. The "vouchers not sent on WhatsApp"
-- list asks for a few actions over the last month, which read all 66,000
-- rows each time. Additive; nothing else changes.
CREATE INDEX IF NOT EXISTS audit_logs_action_created_idx
  ON public.audit_logs (action, created_at DESC);
