-- ──────────────────────────────────────────────────────────────────
-- 253 — stones go out by code, and come back by a code on a slip
--
-- Daksh, Dec 2026: "they will select from codes, what item is going
-- out." And the drawback in 252: ten stones leave on one challan, five
-- come back WITH the paper, and the other five arrive later with no
-- paper at all. "The person who will do this is not that literate, he
-- can only write code in paper and photo it. No matter what vendor or
-- what thing come … our system itself can find."
--
-- So the thing followed is the STONE, not the paper:
--   · a challan line may carry `code` (items[].code), the slab code.
--     READ from slab_requirements when the challan is made and copied.
--     No foreign key, and nothing here ever writes to a slab.
--   · a returning entry carries `slip`: what was written, and which
--     stone that turned out to be. One slip may hold stones from
--     several challans and several vendors, so it is NOT tied to one.
--
-- RLS stays as in 252: on, no policies, service role only.
-- ──────────────────────────────────────────────────────────────────

BEGIN;

ALTER TABLE gate_movements ADD COLUMN IF NOT EXISTS slip jsonb;
-- [{read, code, challan_id, line, broken, state: back|unsure|unknown, options[]}]

-- Written by the slip rather than by a person counting. Only these are
-- replaced when an entry is corrected, read again or removed.
ALTER TABLE gate_challan_returns ADD COLUMN IF NOT EXISTS by_slip boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS gate_challan_returns_move_idx
  ON gate_challan_returns (movement_id) WHERE movement_id IS NOT NULL;

-- ── What one line of one challan still has outside ────────────────
CREATE OR REPLACE FUNCTION gate_line_out(p_challan uuid, p_items jsonb, p_line int, p_except uuid DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT (p_items -> p_line ->> 'qty')::numeric - coalesce((
    SELECT sum((l->>'back')::numeric + (l->>'broken')::numeric + (l->>'missing')::numeric)
      FROM gate_challan_returns r, jsonb_array_elements(r.lines) l
     WHERE r.challan_id = p_challan AND (l->>'line')::int = p_line
       -- p_except: as if this entry's own slip had not been booked yet.
       AND NOT (r.by_slip AND p_except IS NOT NULL AND r.movement_id IS NOT DISTINCT FROM p_except)
  ), 0)
$$;

-- ── Every coded stone not yet back ────────────────────────────────
-- jsonb rather than rows: PostgREST cuts rows at 1000 without a word.
CREATE OR REPLACE FUNCTION gate_codes_outside(p_except uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'code', o.it->>'code', 'name', o.it->>'name', 'remark', o.it->>'remark',
      'challan_id', c.id, 'line', o.n - 1, 'challan_no', c.challan_no,
      'party', c.party, 'left_at', c.left_at) ORDER BY o.it->>'code'), '[]'::jsonb)
    FROM gate_challans c, jsonb_array_elements(c.items) WITH ORDINALITY o(it, n)
   WHERE c.cancelled_at IS NULL AND c.returnable AND o.it->>'code' IS NOT NULL
     AND (c.settled_at IS NULL OR p_except IS NOT NULL)
     AND gate_line_out(c.id, c.items, (o.n - 1)::int, p_except) > 0
$$;

-- ── One stone cannot be on two open challans ──────────────────────
CREATE OR REPLACE FUNCTION gate_assert_codes_free(p_challan uuid, p_items jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE k text; n text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) i WHERE i->>'code' IS NOT NULL) THEN RETURN; END IF;
  -- Two people making challans at the same moment must queue here.
  PERFORM pg_advisory_xact_lock(hashtext('gate_codes'));
  SELECT i->>'code' INTO k FROM jsonb_array_elements(p_items) i
   WHERE i->>'code' IS NOT NULL GROUP BY 1 HAVING count(*) > 1 LIMIT 1;
  IF k IS NOT NULL THEN RAISE EXCEPTION '% is on this challan twice.', k; END IF;
  SELECT m.it->>'code', c.challan_no INTO k, n
    FROM jsonb_array_elements(p_items) WITH ORDINALITY m(it, n)
    JOIN gate_challans c ON c.id <> p_challan AND c.cancelled_at IS NULL AND c.settled_at IS NULL
    JOIN LATERAL jsonb_array_elements(c.items) WITH ORDINALITY o(it, n) ON o.it->>'code' = m.it->>'code'
   WHERE gate_line_out(p_challan, p_items, (m.n - 1)::int) > 0
     AND gate_line_out(c.id, c.items, (o.n - 1)::int) > 0
   LIMIT 1;
  IF k IS NOT NULL THEN RAISE EXCEPTION '% is already on %.', k, n; END IF;
END $$;

CREATE OR REPLACE FUNCTION gate_challan_codes_trg() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN PERFORM gate_assert_codes_free(NEW.id, NEW.items); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS gate_challan_codes ON gate_challans;
CREATE TRIGGER gate_challan_codes BEFORE INSERT OR UPDATE OF items ON gate_challans
  FOR EACH ROW EXECUTE FUNCTION gate_challan_codes_trg();

-- ── Booking a slip ────────────────────────────────────────────────
-- Replaces whatever this entry booked before, so reading it again,
-- correcting it and removing it are all this one call. An empty list
-- puts every stone back outside.
-- p_lines: [{challan_id, line, broken}]
CREATE OR REPLACE FUNCTION gate_set_slip(p_movement uuid, p_lines jsonb, p_by uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE ids uuid[]; v uuid; c gate_challans; mine jsonb; l record; done boolean;
BEGIN
  PERFORM 1 FROM gate_movements WHERE id = p_movement AND direction = 'in' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That entry no longer exists.'; END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO ids FROM (
    SELECT (e->>'challan_id')::uuid x FROM jsonb_array_elements(p_lines) e
    UNION SELECT challan_id FROM gate_challan_returns WHERE movement_id = p_movement AND by_slip) z;
  IF ids IS NULL THEN RETURN; END IF;
  -- Always in id order, so two slips can never wait on each other.
  PERFORM 1 FROM gate_challans WHERE id = ANY(ids) ORDER BY id FOR UPDATE;
  DELETE FROM gate_challan_returns WHERE movement_id = p_movement AND by_slip;

  FOREACH v IN ARRAY ids LOOP
    SELECT * INTO c FROM gate_challans WHERE id = v;
    mine := '[]'::jsonb;
    FOR l IN SELECT (e->>'line')::int AS line, bool_or(coalesce((e->>'broken')::boolean, false)) AS broken
               FROM jsonb_array_elements(p_lines) e WHERE (e->>'challan_id')::uuid = v GROUP BY 1 ORDER BY 1 LOOP
      IF c.cancelled_at IS NOT NULL OR c.left_at IS NULL THEN RAISE EXCEPTION '% has not left the gate.', c.challan_no; END IF;
      IF (c.items -> l.line ->> 'code') IS NULL THEN RAISE EXCEPTION 'That line of % has no code.', c.challan_no; END IF;
      IF gate_line_out(v, c.items, l.line) < 1 THEN
        RAISE EXCEPTION '% already came back.', c.items -> l.line ->> 'code';
      END IF;
      mine := mine || jsonb_build_array(jsonb_build_object('line', l.line,
        'back', CASE WHEN l.broken THEN 0 ELSE 1 END, 'broken', CASE WHEN l.broken THEN 1 ELSE 0 END, 'missing', 0));
    END LOOP;
    IF jsonb_array_length(mine) > 0 THEN
      INSERT INTO gate_challan_returns (challan_id, movement_id, lines, confirmed_by, by_slip)
        VALUES (v, p_movement, mine, p_by, true);
    END IF;

    SELECT bool_and(gate_line_out(v, c.items, i) <= 0) INTO done
      FROM generate_series(0, jsonb_array_length(c.items) - 1) i;
    UPDATE gate_challans SET
      settled_at = CASE WHEN done THEN coalesce(settled_at, now()) END,
      -- A slip counts stones, never loose goods. While any of those are
      -- outside, only a count made by a person says they were looked at.
      last_checked_at = CASE
        WHEN EXISTS (SELECT 1 FROM generate_series(0, jsonb_array_length(c.items) - 1) i
                      WHERE c.items -> i ->> 'code' IS NULL AND gate_line_out(v, c.items, i) > 0)
          THEN (SELECT max(created_at) FROM gate_challan_returns WHERE challan_id = v AND NOT by_slip)
        WHEN jsonb_array_length(mine) = 0
          THEN (SELECT max(created_at) FROM gate_challan_returns WHERE challan_id = v)
        ELSE now() END
      WHERE id = v;
    UPDATE gate_movements SET
      closed_at = CASE WHEN done THEN coalesce(closed_at, now()) END,
      closed_by_id = CASE WHEN done THEN coalesce(closed_by_id, p_movement) END
      WHERE challan_id = v AND direction = 'out';
    -- Putting a stone back outside when it has since gone out again.
    IF NOT done THEN PERFORM gate_assert_codes_free(v, c.items); END IF;
  END LOOP;
END $$;

-- 252's undo, plus the same last check.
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
    last_checked_at = (SELECT max(r.created_at) FROM gate_challan_returns r WHERE r.challan_id = p_challan
      AND (NOT r.by_slip OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(items) e WHERE e->>'code' IS NULL)))
    WHERE id = p_challan;
  UPDATE gate_movements SET closed_at = NULL, closed_by_id = NULL
    WHERE challan_id = p_challan AND direction = 'out';
  PERFORM gate_assert_codes_free(p_challan, (SELECT items FROM gate_challans WHERE id = p_challan));
END $$;

REVOKE ALL ON FUNCTION gate_line_out(uuid, jsonb, int, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_codes_outside(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_assert_codes_free(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_set_slip(uuid, jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION gate_undo_return(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION gate_line_out(uuid, jsonb, int, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gate_codes_outside(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gate_assert_codes_free(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION gate_set_slip(uuid, jsonb, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gate_undo_return(uuid) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
