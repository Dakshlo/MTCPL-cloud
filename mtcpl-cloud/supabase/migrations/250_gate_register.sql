-- ──────────────────────────────────────────────────────────────────
-- 250 — The gate register
--
-- Daksh, Dec 2026: "on our factory gate there is challan verification
-- kind of thing and they have a whatsapp group, they upload the item
-- challan on exit, when the item comes from jobwork they upload the
-- item on entry. so they do all and in month end they sit and maintain
-- the excel manually cause challans are so unorganized."
--
-- The ask was a WhatsApp bot. A bot cannot read their group: Meta's
-- Groups API caps at 8 participants, the business must create the
-- group, and it needs an Official Business Account — their gate group
-- is none of those, and cannot be converted. So the doorway is a phone
-- page that behaves like WhatsApp instead, added to the home screen.
--
-- ── What a row is ─────────────────────────────────────────────────
--
-- One crossing of the gate, in one direction, on one challan. The
-- items on it are a jsonb array rather than a child table because a
-- challan line has no life of its own: nothing points at it, nothing
-- approves it, and it is only ever read with its parent. The same
-- reasoning the Parkota board and the work diary use.
--
-- `closes_id` is the whole reason this is a register and not a photo
-- album: an 'in' may name the 'out' it brings back, so "what is still
-- outside the gate" is a query and not a memory. It is nullable on
-- purpose — plenty of goods come in that never went out, and a man at
-- a gate must never be blocked from recording what he is looking at
-- because the matching paper cannot be found.
--
-- ── Who ───────────────────────────────────────────────────────────
--
-- `profiles.can_man_gate`, granted by name, exactly as the tool store
-- is kept (mig 234). The gate man is not a job title in this company
-- and should not become a role: one UPDATE adds the next person.
--
-- RLS on with no policies — the service-role client is the only way
-- in, and every query gates in code. Same as salary, work log, land.
-- ──────────────────────────────────────────────────────────────────

BEGIN;

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS can_man_gate boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN profiles.can_man_gate IS
  'Mig 250 — may open the gate register at /gate. Granted by name, not by role.';

CREATE TABLE IF NOT EXISTS gate_movements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- 'out' = left the factory, 'in' = came back / arrived.
  direction    text NOT NULL CHECK (direction IN ('out', 'in')),

  -- When it crossed the gate, which is NOT when it was typed in: a
  -- gate man writing up yesterday evening must be able to say so.
  moved_at     timestamptz NOT NULL DEFAULT now(),

  -- To whom it went / from whom it came. Free text: the parties at a
  -- gate are jobworkers, drivers and shops, most of whom will never
  -- be a row in vendors.
  party        text NOT NULL,
  challan_no   text,
  vehicle_no   text,

  -- Why it crossed. Free text with a short suggested set in the UI.
  purpose      text,

  -- [{ name, qty, unit, remark }]
  items        jsonb NOT NULL DEFAULT '[]'::jsonb,
  note         text,

  -- An 'in' that brings back a specific 'out'.
  closes_id    uuid REFERENCES gate_movements(id) ON DELETE SET NULL,

  -- Storage paths in the 'gate-challans' bucket. Several, because a
  -- challan runs to more than one page often enough.
  photo_paths  text[] NOT NULL DEFAULT '{}',

  recorded_by  uuid REFERENCES profiles(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),

  -- Denormalised on the 'out' row: when, and by which 'in', it came
  -- back. The answer to "what is still outside the gate" must be one
  -- indexed query. Deriving it instead — read every closes_id and
  -- subtract — is a growing scan that PostgREST silently truncates at
  -- 1000 rows, and this table gains a few thousand rows a year.
  closed_at    timestamptz,
  closed_by_id uuid REFERENCES gate_movements(id) ON DELETE SET NULL,

  -- A crossing cannot close itself.
  CONSTRAINT gate_no_self_close CHECK (closes_id IS NULL OR closes_id <> id),
  CONSTRAINT gate_no_self_closed_by CHECK (closed_by_id IS NULL OR closed_by_id <> id),
  -- Only an 'out' is ever outstanding.
  CONSTRAINT gate_only_out_closes CHECK (direction = 'out' OR closed_at IS NULL)
);

-- The feed reads newest-first by crossing time; the pending-return
-- list reads every unclosed 'out'.
CREATE INDEX IF NOT EXISTS gate_movements_moved_idx
  ON gate_movements (moved_at DESC);
CREATE INDEX IF NOT EXISTS gate_movements_closes_idx
  ON gate_movements (closes_id) WHERE closes_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS gate_movements_out_idx
  ON gate_movements (direction, moved_at DESC);
-- "Still outside the gate", the register's one standing question.
CREATE INDEX IF NOT EXISTS gate_movements_pending_idx
  ON gate_movements (moved_at DESC)
  WHERE direction = 'out' AND closed_at IS NULL;

ALTER TABLE gate_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gate_movements FROM anon, authenticated;

CREATE OR REPLACE FUNCTION gate_touch_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS gate_movements_touch ON gate_movements;
CREATE TRIGGER gate_movements_touch
  BEFORE UPDATE ON gate_movements
  FOR EACH ROW EXECUTE FUNCTION gate_touch_updated_at();

-- Private bucket; scans are served through short signed URLs.
INSERT INTO storage.buckets (id, name, public)
VALUES ('gate-challans', 'gate-challans', false)
ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
