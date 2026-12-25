-- ──────────────────────────────────────────────────────────────────
-- 254 — a code for every piece that has none
--
-- Daksh, Dec 2026: "for something without a code you need to make a
-- unique code, so in entry or exit we can easily differentiate between
-- items, cause same name and size can be there." Two CHAJJA of 34x23x34
-- on one challan are two pieces, and only a code says which came back.
--
-- One row is one physical piece, for good: the same piece going out
-- again next month keeps its code. Numbers start at 5001 because slab
-- numbers run per temple and the highest is in the hundreds, so a slip
-- that says only "5001" can mean nothing else.
--
-- The challan line carries it as `code`, exactly like a slab code, so
-- everything in 253 (outside, slip, one piece on one open challan)
-- already works for it.
--
-- RLS: on, no policies, service role only, as in 252.
-- ──────────────────────────────────────────────────────────────────

BEGIN;

CREATE SEQUENCE IF NOT EXISTS gate_items_n_seq START 5001;
CREATE TABLE IF NOT EXISTS gate_items (
  n          integer PRIMARY KEY DEFAULT nextval('gate_items_n_seq'),
  code       text GENERATED ALWAYS AS ('ITEM-' || n::text) STORED UNIQUE,
  name       text NOT NULL,
  remark     text,
  created_by uuid REFERENCES profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER SEQUENCE gate_items_n_seq OWNED BY gate_items.n;
ALTER TABLE gate_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_items FROM anon, authenticated;
REVOKE ALL ON SEQUENCE gate_items_n_seq FROM anon, authenticated;
GRANT ALL ON gate_items TO service_role;
GRANT USAGE, SELECT ON SEQUENCE gate_items_n_seq TO service_role;

-- A line marked "make": true becomes a new piece as the challan is
-- saved. In the trigger, so a challan that fails to save makes none.
CREATE OR REPLACE FUNCTION gate_challan_make_items() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE it jsonb; res jsonb := '[]'::jsonb; k text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.items) i WHERE i ? 'make') THEN RETURN NEW; END IF;
  FOR it IN SELECT e FROM jsonb_array_elements(NEW.items) WITH ORDINALITY x(e, o) ORDER BY o LOOP
    IF (it->>'make')::boolean AND it->>'code' IS NULL THEN
      INSERT INTO gate_items (name, remark, created_by)
        VALUES (it->>'name', it->>'remark', NEW.created_by) RETURNING code INTO k;
      it := it || jsonb_build_object('code', k, 'qty', 1);
    END IF;
    res := res || jsonb_build_array(it - 'make');
  END LOOP;
  NEW.items := res;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gate_challan_make_items() FROM PUBLIC, anon, authenticated;

-- Triggers fire in name order: codes are made (a) before they are
-- checked by gate_challan_codes.
DROP TRIGGER IF EXISTS gate_challan_a_make ON gate_challans;
CREATE TRIGGER gate_challan_a_make BEFORE INSERT OR UPDATE OF items ON gate_challans
  FOR EACH ROW EXECUTE FUNCTION gate_challan_make_items();

COMMIT;
NOTIFY pgrst, 'reload schema';
