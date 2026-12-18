-- 243 — how each person likes their notepad to look.
--
-- Font, text size and full-width are reading comfort, not data, and
-- they belong to the PERSON rather than to any one page: set the font
-- once and every notebook you own follows. So they sit on the profile
-- beside theme_preference, which is the same kind of thing, instead of
-- in a table of their own.
--
-- jsonb and not three columns: the set will grow (line spacing, a
-- paper colour) and every one of those would otherwise be a migration
-- and a deploy for a preference nobody else can even see.

alter table public.profiles
  add column if not exists notes_prefs jsonb not null default '{}'::jsonb;

-- A malformed value would reach the browser and be read as settings.
-- Cheap to refuse here; impossible to clean up later.
alter table public.profiles
  drop constraint if exists profiles_notes_prefs_is_object;
alter table public.profiles
  add constraint profiles_notes_prefs_is_object
  check (jsonb_typeof(notes_prefs) = 'object');

comment on column public.profiles.notes_prefs is
  'Notepad display preferences for this person: {font, size, wide}. Read and written only by the /notes server actions.';
