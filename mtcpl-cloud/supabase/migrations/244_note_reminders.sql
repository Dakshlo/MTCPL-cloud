-- 244 — a time on a reminder, and reminders INSIDE a page.
--
-- Two shapes of the same idea:
--
--   • The PAGE has a day (notes.due_at, mig 242). "Ram Mandir — 4 Jul."
--     It drives the chip beside the name in the tree.
--   • A LINE inside a page can carry its own (this table). "/remind →
--     call the stone supplier, Friday 3pm." One page, several of them,
--     each pinging on its own.
--
-- WHY A TABLE AND NOT THE BLOCK ITSELF
--
-- A block lives in notes.body, which the browser rewrites WHOLE on
-- every autosave. If "already reminded" were a field on the block, the
-- sweep would stamp it in the body and the very next keystroke would
-- send the client's older copy back over the top — the stamp gone, and
-- the reminder firing again the next morning, and the morning after.
-- That is the one failure that makes somebody switch reminders off.
--
-- So the block holds what the person typed (text, when) and this table
-- holds what the SERVER knows (whether it has gone out). The body
-- cannot clobber a column it does not contain. saveNoteAction keeps
-- the two in step: every save upserts a row per reminder block and
-- deletes the rows whose block is gone.

create table if not exists public.note_reminders (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  note_id     uuid not null references public.notes(id) on delete cascade,
  -- The block it belongs to, as the body numbers it. Unique per note,
  -- so a save upserts rather than piling up a row per keystroke.
  block_id    text not null,
  text        text not null default '',
  remind_at   timestamptz not null,
  has_time    boolean not null default false,
  reminded_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint note_reminders_block_once unique (note_id, block_id)
);

-- The sweep's only question: what is due and not yet sent? Partial, so
-- the index holds just the handful still waiting rather than every
-- reminder ever set.
create index if not exists note_reminders_pending_idx
  on public.note_reminders (remind_at)
  where reminded_at is null;

create index if not exists note_reminders_owner_idx
  on public.note_reminders (owner_id, remind_at);

-- Same as notes: reachable only through the server, which filters on
-- owner_id itself. A private notebook does not get a second reader.
alter table public.note_reminders enable row level security;
revoke all on public.note_reminders from anon, authenticated;

-- Did the person pick a clock time, or only a day? Without this the
-- only way to tell is to look for exactly 08:00 and guess, which is
-- wrong for anyone who means eight in the morning.
alter table public.notes
  add column if not exists due_has_time boolean not null default false;

comment on table public.note_reminders is
  'One reminder line inside a page (mig 244). The block in notes.body holds what was typed; this holds whether it has been sent.';
