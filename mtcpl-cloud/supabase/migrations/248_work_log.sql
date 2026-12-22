-- 248: MY DAY — a personal register of what you worked on, and when.
--
-- Not a to-do list. A to-do list says what you meant to do; this says
-- what you actually did and for how long, which is the thing you need
-- when somebody asks why a job did not get done today.
--
-- One row is one stretch of work: a title, when it started, and when
-- it stopped. A NULL ended_at means it is still running — that is the
-- whole of the "in progress" state, so there is no status column to
-- drift out of step with the clock.
--
-- Private per person. Every query filters on owner_id and the table
-- carries RLS with no policies, so nothing reaches it except through
-- the server code that sets that filter.

create table if not exists public.work_log (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id),
  title       text not null,
  detail      text,
  started_at  timestamptz not null,
  ended_at    timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- A stretch of work cannot finish before it began. Cheap to say
  -- here, and it stops a mistyped time from printing a negative
  -- duration on the one screen whose job is to be believed.
  constraint work_log_ends_after_start
    check (ended_at is null or ended_at >= started_at)
);

-- The day view: everything of mine, newest first.
create index if not exists idx_work_log_owner_day
  on public.work_log (owner_id, started_at desc);

-- "What am I on right now" — the hero of the page, so it gets its own
-- partial index rather than scanning a year to find two rows.
create index if not exists idx_work_log_running
  on public.work_log (owner_id, started_at desc)
  where ended_at is null;

alter table public.work_log enable row level security;

notify pgrst, 'reload schema';
