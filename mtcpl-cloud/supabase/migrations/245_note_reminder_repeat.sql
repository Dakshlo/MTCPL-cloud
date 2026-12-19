-- 245 — reminders that come back.
--
-- "Every day", "every week", "every month", "every year". A payment
-- that falls on the 5th is not a thing you write down twelve times.
--
-- TWO DATES, NOT ONE — the important part.
--
--   start_at / due_at  what the PERSON set. Never moves on its own.
--   remind_at          when it goes out NEXT. The sweep moves this.
--
-- They have to be separate. The reminder block lives in notes.body,
-- which the browser rewrites whole on every autosave, and the body
-- only ever knows the date he typed. If the sweep advanced remind_at
-- and the save compared the block against remind_at, every keystroke
-- after a ping would look like "he changed the date", drag the
-- reminder back to yesterday and fire it all over again.
--
-- Comparing against start_at instead, the body and the schedule can
-- both be right at once: he still sees the 5th, the sweep is already
-- aiming at next month's 5th.

alter table public.note_reminders
  add column if not exists repeat text not null default 'none',
  add column if not exists start_at timestamptz;

-- Rows written before today repeat not at all and started where they
-- are now.
update public.note_reminders set start_at = remind_at where start_at is null;

alter table public.note_reminders
  alter column start_at set not null;

alter table public.note_reminders
  drop constraint if exists note_reminders_repeat_known;
alter table public.note_reminders
  add constraint note_reminders_repeat_known
  check (repeat in ('none','daily','weekly','monthly','yearly'));

alter table public.notes
  add column if not exists due_repeat text not null default 'none';

alter table public.notes
  drop constraint if exists notes_due_repeat_known;
alter table public.notes
  add constraint notes_due_repeat_known
  check (due_repeat in ('none','daily','weekly','monthly','yearly'));

comment on column public.note_reminders.start_at is
  'What the person set, as the page body still shows it. remind_at is the next firing and moves on its own — see migration 245.';
