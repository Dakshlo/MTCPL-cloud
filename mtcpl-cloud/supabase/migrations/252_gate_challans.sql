-- ──────────────────────────────────────────────────────────────────
-- 252 — challans we print ourselves, and counting what comes back
--
-- Daksh, Dec 2026: "make a page on which we can create challan … print
-- it, one we will keep, one will go with jobwork items. gate keeper
-- will scan the challan on exit … when the item will arrive he will
-- again scan it. but if we send 10 items and only few come back —
-- broken, missing — how will our system know?"
--
-- And: "this is completely new thing not linked with our cnc, slabs
-- code." So nothing here references slabs, carving, vendors, dispatch
-- or invoicing. The only tables it touches are its own, the gate
-- register (mig 250) and profiles.
--
-- THE ANSWER TO "HOW WILL IT KNOW": every line of a challan has a
-- quantity sent, and every return is counted per line into three piles
-- — back, broken, missing. Whatever is left over is still outside:
--
--     still out = sent − back − broken − missing
--
-- Nothing is ever ASSUMED returned. A challan settles only when every
-- line reaches zero, so four items nobody mentioned stay on the list.
-- Returns are rows, not a flag, because goods come back in two trips.
--
-- RLS on, NO policies: service-role only, gated in code.
-- ──────────────────────────────────────────────────────────────────

BEGIN;

CREATE TABLE IF NOT EXISTS gate_challan_counters (
  fy text PRIMARY KEY,
  n  integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS gate_challans (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_no      text UNIQUE NOT NULL,
  party           text NOT NULL,
  party_phone     text,
  party_address   text,
  vehicle_no      text,
  purpose         text NOT NULL DEFAULT 'Jobwork',
  -- false = a sale, a gift: it is not expected back and settles at the gate.
  returnable      boolean NOT NULL DEFAULT true,
  expected_back   date,
  -- [{name, qty, unit, remark}]. A return names a line by its INDEX, so
  -- items may not change once the goods have left (enforced in code).
  items           jsonb NOT NULL,
  note            text,
  left_at         timestamptz,   -- first exit through the gate
  last_in_at      timestamptz,   -- latest entry through the gate
  last_checked_at timestamptz,   -- latest time the office counted
  settled_at      timestamptz,   -- every line accounted for
  cancelled_at    timestamptz,
  created_by      uuid REFERENCES profiles(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gate_challan_has_items
    CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) > 0)
);

CREATE INDEX IF NOT EXISTS gate_challans_created_idx ON gate_challans (created_at DESC);
CREATE INDEX IF NOT EXISTS gate_challans_open_idx
  ON gate_challans (left_at) WHERE settled_at IS NULL AND cancelled_at IS NULL;

-- One counting session by the office. lines: [{line, back, broken, missing}]
CREATE TABLE IF NOT EXISTS gate_challan_returns (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challan_id   uuid NOT NULL REFERENCES gate_challans(id) ON DELETE CASCADE,
  movement_id  uuid REFERENCES gate_movements(id) ON DELETE SET NULL,
  lines        jsonb NOT NULL,
  note         text,
  confirmed_by uuid REFERENCES profiles(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gate_challan_returns_idx ON gate_challan_returns (challan_id, created_at);

-- ── The gate register learns to be photo-only ─────────────────────
-- The man at the gate sends pictures and nothing else, so a crossing is
-- saved BEFORE anybody knows whose goods they are. party goes nullable.
ALTER TABLE gate_movements ALTER COLUMN party DROP NOT NULL;
ALTER TABLE gate_movements
  ADD COLUMN IF NOT EXISTS challan_id  uuid REFERENCES gate_challans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS goods_paths text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS read_status text NOT NULL DEFAULT 'done',
  -- What is wrong or missing, in words the office can act on.
  ADD COLUMN IF NOT EXISTS problems    text[] NOT NULL DEFAULT '{}',
  -- What the AI saw ticked on a returning paper. A PROPOSAL only.
  ADD COLUMN IF NOT EXISTS ticks       jsonb,
  ADD COLUMN IF NOT EXISTS alerted_at  timestamptz;
ALTER TABLE gate_movements DROP CONSTRAINT IF EXISTS gate_read_status_ok;
ALTER TABLE gate_movements ADD CONSTRAINT gate_read_status_ok
  CHECK (read_status IN ('pending','done','failed'));
CREATE INDEX IF NOT EXISTS gate_movements_challan_idx
  ON gate_movements (challan_id) WHERE challan_id IS NOT NULL;

ALTER TABLE gate_challan_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE gate_challans         ENABLE ROW LEVEL SECURITY;
ALTER TABLE gate_challan_returns  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_challan_counters, gate_challans, gate_challan_returns FROM anon, authenticated;

-- ── Numbering: GC-2627-0001, per Indian financial year ────────────
-- A counter row rather than a sequence: it rolls back with a failed
-- insert, so the printed book has no holes. GC so it can never be
-- mistaken for CH- / INV- / JW-, which belong to other modules.
CREATE OR REPLACE FUNCTION gate_challan_number() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE d date := (now() AT TIME ZONE 'Asia/Kolkata')::date; y int; f text; k int;
BEGIN
  IF NEW.challan_no IS NULL OR NEW.challan_no = '' THEN
    y := extract(year FROM d)::int - CASE WHEN extract(month FROM d) < 4 THEN 1 ELSE 0 END;
    f := lpad((y % 100)::text, 2, '0') || lpad(((y + 1) % 100)::text, 2, '0');
    INSERT INTO gate_challan_counters AS c (fy, n) VALUES (f, 1)
      ON CONFLICT (fy) DO UPDATE SET n = c.n + 1 RETURNING n INTO k;
    NEW.challan_no := 'GC-' || f || '-' || lpad(k::text, 4, '0');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS gate_challan_number_trg ON gate_challans;
CREATE TRIGGER gate_challan_number_trg BEFORE INSERT ON gate_challans
  FOR EACH ROW EXECUTE FUNCTION gate_challan_number();

DROP TRIGGER IF EXISTS gate_challans_touch ON gate_challans;
CREATE TRIGGER gate_challans_touch BEFORE UPDATE ON gate_challans
  FOR EACH ROW EXECUTE FUNCTION gate_touch_updated_at();

-- ── Counting a return ─────────────────────────────────────────────
-- In the database, under a row lock, because two people counting the
-- same lorry at once must not book ten items back out of six.
CREATE OR REPLACE FUNCTION gate_confirm_return(
  p_challan uuid, p_movement uuid, p_lines jsonb, p_note text, p_by uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
DECLARE c gate_challans; i int; sent numeric; had numeric; b numeric; k numeric; m numeric;
        total numeric := 0; done boolean := true;
BEGIN
  SELECT * INTO c FROM gate_challans WHERE id = p_challan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That challan no longer exists.'; END IF;
  IF c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'That challan was cancelled.'; END IF;
  IF p_movement IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_movements WHERE id = p_movement AND challan_id = p_challan AND direction = 'in'
  ) THEN RAISE EXCEPTION 'That entry does not belong to this challan.'; END IF;

  FOR i IN 0 .. jsonb_array_length(c.items) - 1 LOOP
    sent := (c.items -> i ->> 'qty')::numeric;
    SELECT coalesce(sum((l->>'back')::numeric + (l->>'broken')::numeric + (l->>'missing')::numeric), 0)
      INTO had FROM gate_challan_returns r, jsonb_array_elements(r.lines) l
      WHERE r.challan_id = p_challan AND (l->>'line')::int = i;
    SELECT coalesce(sum((l->>'back')::numeric), 0), coalesce(sum((l->>'broken')::numeric), 0),
           coalesce(sum((l->>'missing')::numeric), 0)
      INTO b, k, m FROM jsonb_array_elements(p_lines) l WHERE (l->>'line')::int = i;
    IF b < 0 OR k < 0 OR m < 0 THEN RAISE EXCEPTION 'A count cannot be below zero.'; END IF;
    IF had + b + k + m > sent THEN
      RAISE EXCEPTION '%: only % left to count.', c.items -> i ->> 'name', trim_scale(sent - had);
    END IF;
    total := total + b + k + m;
    IF had + b + k + m < sent THEN done := false; END IF;
  END LOOP;
  IF total = 0 THEN RAISE EXCEPTION 'Nothing was counted.'; END IF;

  INSERT INTO gate_challan_returns (challan_id, movement_id, lines, note, confirmed_by)
    VALUES (p_challan, p_movement, p_lines, p_note, p_by);
  UPDATE gate_challans SET last_checked_at = now(),
         settled_at = CASE WHEN done THEN now() END WHERE id = p_challan;
  IF done THEN
    UPDATE gate_movements SET closed_at = now(), closed_by_id = p_movement
     WHERE challan_id = p_challan AND direction = 'out' AND closed_at IS NULL;
  END IF;
  RETURN done;
END $$;

-- Take back the latest count: a miscount must be correctable.
CREATE OR REPLACE FUNCTION gate_undo_return(p_challan uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v uuid;
BEGIN
  PERFORM 1 FROM gate_challans WHERE id = p_challan FOR UPDATE;
  SELECT id INTO v FROM gate_challan_returns WHERE challan_id = p_challan
    ORDER BY created_at DESC LIMIT 1;
  IF v IS NULL THEN RAISE EXCEPTION 'There is no count to undo.'; END IF;
  DELETE FROM gate_challan_returns WHERE id = v;
  UPDATE gate_challans SET settled_at = NULL,
    last_checked_at = (SELECT max(created_at) FROM gate_challan_returns WHERE challan_id = p_challan)
    WHERE id = p_challan;
  UPDATE gate_movements SET closed_at = NULL, closed_by_id = NULL
    WHERE challan_id = p_challan AND direction = 'out';
END $$;

-- Postgres hands EXECUTE to everyone by default. Not these.
REVOKE ALL ON FUNCTION gate_confirm_return(uuid, uuid, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_undo_return(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gate_confirm_return(uuid, uuid, jsonb, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gate_undo_return(uuid) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
