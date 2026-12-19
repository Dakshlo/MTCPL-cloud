-- 246 — a password on a notebook.
--
-- He asked for it himself: some of what he writes is his and should
-- not be readable by whoever happens to be standing at his laptop.
--
-- WHAT THIS IS, AND WHAT IT IS NOT
--
-- This is a DOOR, not a safe. The body stays in plain jsonb exactly as
-- before; the password decides whether the application will hand it to
-- a browser, and nothing more. Anyone with database access can still
-- read a locked page. Encrypting the body with a key derived from the
-- password would be the stronger thing and is also the thing that
-- loses a notebook forever the first time a 60-year-old forgets a
-- word he typed once in December. The door is the right trade here,
-- and the person is told so in plain language in the lock dialog.
--
-- THE PASSWORD IS NEVER STORED. scrypt (node:crypto, N=16384) over a
-- per-note random 16-byte salt; only the digest and the salt land
-- here. A per-NOTE salt, not one per person, so two notebooks given
-- the same word do not produce the same digest.
--
-- SCOPE: a lock covers the notebook and everything inside it. A page
-- nested under a locked notebook is sealed by that lock and may carry
-- its own as well — the rule the server enforces is that EVERY locked
-- ancestor-or-self must have been opened this session.
--
-- WHERE "OPENED THIS SESSION" LIVES: not here. It is a signed,
-- httpOnly cookie tied to the owner's id, so it dies with the browser
-- and cannot be carried to another account. See lib/notes-lock.ts.

alter table notes
  add column if not exists lock_hash  text,
  add column if not exists lock_salt  text,
  add column if not exists locked_at  timestamptz;

-- A digest with no salt can never be verified again, and a salt with
-- no digest is a lock that refuses every password: both halves land
-- together or neither does.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'notes_lock_pair'
  ) then
    alter table notes add constraint notes_lock_pair
      check ((lock_hash is null) = (lock_salt is null));
  end if;
end $$;

-- Every page load asks "which of this person's notes carry a lock" to
-- work out what it may ship. Partial: almost no note is locked.
create index if not exists notes_locked_idx
  on notes (owner_id)
  where lock_hash is not null;

comment on column notes.lock_hash is
  'scrypt digest of the page password (hex). Never the password.';
comment on column notes.lock_salt is
  'Per-note random salt for lock_hash (hex).';
comment on column notes.locked_at is
  'When the lock was last set. Audit only; nothing reads it to decide.';

notify pgrst, 'reload schema';
