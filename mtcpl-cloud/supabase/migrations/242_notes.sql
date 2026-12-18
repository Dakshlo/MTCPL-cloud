-- ══════════════════════════════════════════════════════════════════
-- 242 — Notes: a private notebook, nested like Notion
-- ══════════════════════════════════════════════════════════════════
--
-- Daksh, Dec 2026, relaying his father: "he need a note or notepad
-- thing on software… what my dad want is only his notes he can see and
-- he can make tab in that. eg he first make Ram Mandir and in that he
-- make another tab in that he write."
--
-- So: a tree, not a list. A note IS a tab and a page at once — the
-- Notion model — because "a tab inside a tab" and "a page inside a
-- page" are the same shape, and building tabs and pages as two
-- different things would mean two of everything forever.
--
-- ── PRIVATE MEANS PRIVATE ─────────────────────────────────────────
--
-- Every other table in this app is shared: the whole point of the
-- software is that the office can see each other's work. This one is
-- the opposite, and it is the first table here that is nobody's
-- business but its owner's.
--
-- That is enforced in three places, not one:
--   1. owner_id on the row, and every server action filters on it.
--   2. RLS on with NO policies, and anon/authenticated revoked — the
--      house convention (mig 237): the table is unreachable except
--      through the server with the service key.
--   3. The page itself is role-gated.
--
-- Deliberately NO "shared with" column. Adding sharing later is a new
-- table; adding privacy later is a migration you cannot run backwards
-- over notes people have already written in confidence.
--
-- ── THE BODY IS BLOCKS, NOT HTML ──────────────────────────────────
--
-- body is a jsonb array of blocks: [{id, type, text, checked}]. Types
-- are paragraph / h1 / h2 / h3 / bullet / number / todo / quote /
-- divider — the handful a person actually uses.
--
-- Not HTML, on purpose. HTML in, HTML out means a sanitiser standing
-- between the writer and their own words forever, and a sanitiser is
-- a thing you get wrong once. Blocks of plain text render through
-- React as text and can never be script. The cost is that inline bold
-- is written **like this** rather than with a button, which is a trade
-- worth making for a notebook nobody else can open.
--
-- ── REMINDERS ─────────────────────────────────────────────────────
--
-- "if we get best design and it works we will think more like
--  notification or reminder for notes if any seted timeline, deadline"
--
-- Nothing reads due_at or remind_at yet and no UI sets them. They are
-- here so that turning reminders on later is a feature, not a
-- migration against a table full of notes.

begin;

create table if not exists public.notes (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  -- NULL = a top-level notebook. Otherwise the note this one sits
  -- inside. Cascade: deleting "Ram Mandir" takes its pages with it,
  -- which is what deleting a notebook means to the person doing it.
  parent_id   uuid references public.notes(id) on delete cascade,

  title       text not null default '',
  -- One emoji, shown in the tree. Cosmetic, and the single cheapest
  -- thing that makes a list of notes scannable.
  icon        text,
  body        jsonb not null default '[]'::jsonb,

  -- Order among siblings. Sparse (10, 20, 30…) so a note can be moved
  -- between two others without renumbering the whole level.
  position    integer not null default 0,

  -- Groundwork only — see the note above.
  due_at      timestamptz,
  remind_at   timestamptz,
  reminded_at timestamptz,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- A body that is not a JSON array would break every reader. Cheap to
-- assert here, impossible to repair quietly later.
alter table public.notes drop constraint if exists notes_body_is_array;
alter table public.notes add  constraint notes_body_is_array
  check (jsonb_typeof(body) = 'array');

-- A note may not sit inside itself. Deeper cycles are prevented in the
-- move action, which walks the ancestors; this catches the one case a
-- single UPDATE can create.
alter table public.notes drop constraint if exists notes_no_self_parent;
alter table public.notes add  constraint notes_no_self_parent
  check (parent_id is null or parent_id <> id);

-- The tree, one level at a time: "children of X, in order". Covers the
-- top level too, where parent_id is null.
create index if not exists notes_owner_parent_pos_idx
  on public.notes (owner_id, parent_id, position, created_at);

-- "What was I last working on" — the editor opens on it.
create index if not exists notes_owner_updated_idx
  on public.notes (owner_id, updated_at desc);

comment on table public.notes is
  'Mig 242 — private nested notebook, one tree per person. Blocks, not '
  'HTML. RLS on with no policies: reachable only through the server.';

-- ── Shut, like the bills table ────────────────────────────────────
alter table public.notes enable row level security;
revoke all on public.notes from anon, authenticated;

notify pgrst, 'reload schema';

commit;
