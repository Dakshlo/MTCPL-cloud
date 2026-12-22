-- ══════════════════════════════════════════════════════════════════
-- 249 — ONE password for the whole Notepad
-- ══════════════════════════════════════════════════════════════════
--
-- Daksh, Dec 2026: "in notepad we have individual lock instead make
-- master lock."
--
-- Migration 246 put a password on each notebook, and nesting meant a
-- page could sit behind two or three of them. That is a reasonable
-- shape for somebody who wants most of a notebook open and one corner
-- shut. It is the wrong shape for the person actually using this: a
-- 60-year-old with eight notebooks, who wants the notepad itself to
-- be his and does not want to invent and remember a different word
-- for each one.
--
-- So the door moves up to the front. One password per person. Give it
-- once and the whole notepad is open for the session; until then
-- nothing of it leaves the server — not a page, not a title, not the
-- shape of the tree.
--
-- ── WHAT THIS STILL IS NOT ────────────────────────────────────────
--
-- Still a door, not a safe. The writing stays in plain jsonb; the
-- password decides whether the application will hand it to a browser.
-- Somebody with database access can still read it, and the dialog
-- says so. Encrypting under a key derived from the password is the
-- stronger thing and also the thing that loses eight notebooks the
-- first time he cannot remember a word he typed in December.
--
-- What DID get stronger: with one door at the front there is nothing
-- to ship before it is opened, so a shut notepad now sends a password
-- box and nothing else. Under 246 a locked notebook's own name went
-- out so there was something to knock on.
--
-- ── THE PASSWORD IS NEVER STORED ──────────────────────────────────
--
-- scrypt (node:crypto, N=16384) over a per-person random 16-byte
-- salt. Only the digest and the salt land here. See lib/notes-lock.ts.

create table if not exists public.note_locks (
  owner_id   uuid primary key references public.profiles(id) on delete cascade,
  lock_hash  text not null,
  lock_salt  text not null,
  locked_at  timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.note_locks is
  'One Notepad password per person (mig 249). A row here means that '
  'person''s whole notepad is behind a password; no row means it is open.';
comment on column public.note_locks.lock_hash is
  'scrypt digest of the notepad password (hex). Never the password.';
comment on column public.note_locks.lock_salt is
  'Per-person random salt for lock_hash (hex).';

-- House convention (migs 237, 242): private tables are unreachable
-- except through the server with the service key.
alter table public.note_locks enable row level security;
revoke all on public.note_locks from anon, authenticated;

-- ── Carry the per-notebook passwords up ───────────────────────────
--
-- Somebody who locked a notebook under 246 chose a word and expects
-- it to keep working. Rather than wiping those locks and leaving him
-- to discover his notepad is open, the password he already set
-- becomes his notepad password — the same digest and salt, so the
-- word he knows still opens it.
--
-- If a person locked more than one notebook with different words,
-- only one of them can become the master. The most recently set wins,
-- because it is the one he is most likely to remember.
insert into public.note_locks (owner_id, lock_hash, lock_salt, locked_at)
select distinct on (n.owner_id)
       n.owner_id, n.lock_hash, n.lock_salt, coalesce(n.locked_at, now())
from public.notes n
where n.lock_hash is not null and n.lock_salt is not null
order by n.owner_id, n.locked_at desc nulls last
on conflict (owner_id) do nothing;

-- ── Retire the per-note columns ───────────────────────────────────
--
-- Dropped rather than left in place. Every value they held has just
-- been copied above; what would remain is a set of stale digests that
-- nothing reads, sitting next to a column name that invites the next
-- person to wire them back up and quietly reintroduce the two-door
-- model this migration removes.
drop index if exists notes_locked_idx;

alter table public.notes drop constraint if exists notes_lock_pair;

alter table public.notes
  drop column if exists lock_hash,
  drop column if exists lock_salt,
  drop column if exists locked_at;

notify pgrst, 'reload schema';
