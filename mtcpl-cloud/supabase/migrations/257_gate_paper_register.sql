-- ──────────────────────────────────────────────────────────────────
-- 257 — the gate goes to paper; the office types the dates in
--
-- Daksh, 30 Dec 2026: "that gate register i think its not possible for
-- our infra to use … we are considering to make it manual hand
-- register." So nobody at the gate touches a phone. The printed GATE
-- COPY of a challan is the register page: the man ticks what went, and
-- stamps a date beside each code as it comes back. Once a week the
-- office copies those dates in here.
--
-- Two things stood in the way:
--   · a challan only counted as "left" when the gate sent an exit
--     PHOTO, and returns can only be counted on one that has left;
--   · a return was dated by the moment it was typed, so everything
--     typed on a Saturday "came back" on a Saturday.
--
-- The photo flow still works exactly as before. Both may be used.
-- ──────────────────────────────────────────────────────────────────

BEGIN;

-- The office's own word for when goods went out. Kept apart from
-- left_at, because left_at is re-derived from the gate's photos every
-- time one is recorded or removed and would be wiped.
ALTER TABLE gate_challans ADD COLUMN IF NOT EXISTS left_by_hand timestamptz;

-- The date stamped on the sheet. Null = the day it was entered.
ALTER TABLE gate_challan_returns ADD COLUMN IF NOT EXISTS came_on date;

-- ── "The goods went out on …" (p_on null takes it back) ───────────
CREATE OR REPLACE FUNCTION gate_set_left(p_challan uuid, p_on date) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE c gate_challans; today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; t timestamptz;
BEGIN
  SELECT * INTO c FROM gate_challans WHERE id = p_challan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That challan no longer exists.'; END IF;
  IF c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'That challan was cancelled.'; END IF;

  IF p_on IS NULL THEN
    IF EXISTS (SELECT 1 FROM gate_challan_returns WHERE challan_id = p_challan) THEN
      RAISE EXCEPTION 'Something has already come back on this challan. Undo that first.';
    END IF;
    SELECT min(moved_at) INTO t FROM gate_movements WHERE challan_id = p_challan AND direction = 'out';
    IF t IS NOT NULL THEN RAISE EXCEPTION 'The gate has a photo of these goods going out.'; END IF;
    UPDATE gate_challans SET left_by_hand = NULL, left_at = NULL,
      settled_at = CASE WHEN c.returnable THEN c.settled_at END WHERE id = p_challan;
    RETURN;
  END IF;

  IF c.left_at IS NOT NULL THEN
    RAISE EXCEPTION 'These goods are already marked as gone, on %.', to_char(c.left_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY');
  END IF;
  IF p_on > today THEN RAISE EXCEPTION 'That date has not come yet.'; END IF;
  -- A sheet written by hand in a power cut is older than its challan,
  -- by days. By months, it is a slip of the year.
  IF p_on < (c.created_at AT TIME ZONE 'Asia/Kolkata')::date - 31 THEN
    RAISE EXCEPTION 'That is long before the challan was made. Check the year.';
  END IF;
  t := CASE WHEN p_on = today THEN now() ELSE (p_on + time '12:00') AT TIME ZONE 'Asia/Kolkata' END;
  UPDATE gate_challans SET left_by_hand = t, left_at = t,
    -- Not expected back (a sale): leaving is the end of it.
    settled_at = CASE WHEN c.returnable THEN c.settled_at ELSE t END WHERE id = p_challan;
END $$;

-- ── 252's count, now with the date it happened ────────────────────
-- DROP first: a second signature beside the old one is how
-- finish_block_cut ended up running the wrong body for months.
DROP FUNCTION IF EXISTS gate_confirm_return(uuid, uuid, jsonb, text, uuid);
CREATE OR REPLACE FUNCTION gate_confirm_return(
  p_challan uuid, p_movement uuid, p_lines jsonb, p_note text, p_by uuid, p_on date DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
DECLARE c gate_challans; i int; sent numeric; had numeric; b numeric; k numeric; m numeric;
        total numeric := 0; done boolean := true; went date;
BEGIN
  SELECT * INTO c FROM gate_challans WHERE id = p_challan FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That challan no longer exists.'; END IF;
  IF c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'That challan was cancelled.'; END IF;
  IF c.left_at IS NULL THEN RAISE EXCEPTION 'First enter the date the goods went out.'; END IF;
  IF p_movement IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM gate_movements WHERE id = p_movement AND challan_id = p_challan AND direction = 'in'
  ) THEN RAISE EXCEPTION 'That entry does not belong to this challan.'; END IF;
  IF p_on IS NOT NULL THEN
    went := (c.left_at AT TIME ZONE 'Asia/Kolkata')::date;
    IF p_on > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
      RAISE EXCEPTION '% has not come yet.', to_char(p_on, 'FMDD Mon YYYY');
    END IF;
    IF p_on < went THEN
      RAISE EXCEPTION 'The goods went out on %, so they cannot be back on %.', to_char(went, 'FMDD Mon YYYY'), to_char(p_on, 'FMDD Mon YYYY');
    END IF;
  END IF;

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
      IF c.items -> i ->> 'code' IS NOT NULL THEN
        RAISE EXCEPTION '% was already entered.', c.items -> i ->> 'code';
      END IF;
      RAISE EXCEPTION '%: only % left to count.', c.items -> i ->> 'name', trim_scale(sent - had);
    END IF;
    total := total + b + k + m;
    IF had + b + k + m < sent THEN done := false; END IF;
  END LOOP;
  IF total = 0 THEN RAISE EXCEPTION 'Nothing was counted.'; END IF;

  -- clock_timestamp, not now(): several dates saved together must still
  -- have an order, or "undo the last one" would pick any of them.
  INSERT INTO gate_challan_returns (challan_id, movement_id, lines, note, confirmed_by, came_on, created_at)
    VALUES (p_challan, p_movement, p_lines, p_note, p_by, p_on, clock_timestamp());
  UPDATE gate_challans SET last_checked_at = now(),
         settled_at = CASE WHEN done THEN now() END WHERE id = p_challan;
  IF done THEN
    UPDATE gate_movements SET closed_at = now(), closed_by_id = p_movement
     WHERE challan_id = p_challan AND direction = 'out' AND closed_at IS NULL;
  END IF;
  RETURN done;
END $$;

-- ── One sheet, all its dates, all or nothing ──────────────────────
-- p_days: [{on: '2027-01-03', lines: [{line, back, broken, missing}]}]
CREATE OR REPLACE FUNCTION gate_enter_sheet(
  p_challan uuid, p_movement uuid, p_days jsonb, p_note text, p_by uuid
) RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
DECLARE d record; done boolean;
BEGIN
  FOR d IN SELECT (e->>'on')::date AS came, e->'lines' AS lines, row_number() OVER (ORDER BY e->>'on') AS n
             FROM jsonb_array_elements(p_days) e ORDER BY e->>'on' LOOP
    done := gate_confirm_return(p_challan, p_movement, d.lines, CASE WHEN d.n = 1 THEN p_note END, p_by, d.came);
  END LOOP;
  IF done IS NULL THEN RAISE EXCEPTION 'Nothing was entered.'; END IF;
  RETURN done;
END $$;

REVOKE ALL ON FUNCTION gate_set_left(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_confirm_return(uuid, uuid, jsonb, text, uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_enter_sheet(uuid, uuid, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gate_set_left(uuid, date) TO service_role;
GRANT EXECUTE ON FUNCTION gate_confirm_return(uuid, uuid, jsonb, text, uuid, date) TO service_role;
GRANT EXECUTE ON FUNCTION gate_enter_sheet(uuid, uuid, jsonb, text, uuid) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
