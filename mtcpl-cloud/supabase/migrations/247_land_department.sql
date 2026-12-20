-- 247: LAND department (Daksh, Dec 2026) — where the land papers are.
--
-- A register of the land the company owns, and of the custody of its
-- documents. Owner / developer / ACCOUNTANT★ (NOT the plain accountant
-- — asked and confirmed; Vehicles went the other way).
--
-- Two states, and the whole module turns on them:
--   • in hand — the papers are with us
--   • bank    — issued against a bank guarantee or a loan, so the bank
--               is holding them. We record WHICH bank and WHAT FOR.
--
-- Deliberately NOT here: money. No purchase value, no valuation. Asked
-- and confirmed — this is a document register, not a finance surface,
-- and keeping figures out of it keeps it out of anything that has to
-- reconcile.
--
-- Deliberately NOT here: a scan reader. The document is attached and
-- the facts are typed beside it. The AI read can be added later over
-- the same columns without touching anything stored.
--
-- Same service-role posture as salary and vehicles: RLS on, no
-- policies — every read and write goes through server code that has
-- already checked the role.

create table if not exists public.land_properties (
  id             uuid primary key default gen_random_uuid(),
  -- What they call it on site: "Kharkhoda 12 bigha". Not derived from
  -- the khasra, because nobody says the khasra out loud.
  name           text not null,
  khasra_no      text,
  village        text,
  tehsil         text,
  district       text,
  state          text,
  area_value     numeric,
  area_unit      text,                      -- bigha / acre / hectare / sq yard / sq ft
  owner_name     text,                      -- whose name the paper is in
  registry_no    text,
  registry_date  date,

  -- ── Custody ────────────────────────────────────────────────────
  -- 'hand' or 'bank'. bank_name and pledged_for carry meaning only
  -- while custody = 'bank'; they are LEFT ALONE when the papers come
  -- back, so the history strip can still say where they had been.
  custody        text not null default 'hand' check (custody in ('hand','bank')),
  bank_name      text,
  -- Free text on purpose. A guarantee can be against a temple tender,
  -- a machine loan or an overdraft, and only one of those three is a
  -- row in a table we have.
  pledged_for    text,
  custody_since  date,

  notes          text,
  archived       boolean not null default false,

  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles(id),
  updated_at     timestamptz not null default now()
);

create table if not exists public.land_documents (
  id           uuid primary key default gen_random_uuid(),
  land_id      uuid not null references public.land_properties(id) on delete cascade,
  name         text not null,
  path         text not null,                 -- storage path in "land-docs"
  mime         text,
  size         numeric,
  doc_type     text,                          -- Registry / Patta / Mutation / Map / Tax receipt / Other
  uploaded_by  uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);

-- Every move between our hands and a bank's, kept for good.
--
-- Not asked for. Added because the first question anyone will have of
-- this register is "how long has that paper been sitting with HDFC",
-- and because a custody record that can be changed with no trace is
-- not a custody record. One row per move, never updated.
create table if not exists public.land_custody_log (
  id           uuid primary key default gen_random_uuid(),
  land_id      uuid not null references public.land_properties(id) on delete cascade,
  to_custody   text not null check (to_custody in ('hand','bank')),
  bank_name    text,
  pledged_for  text,
  moved_on     date not null default (now() at time zone 'Asia/Kolkata')::date,
  note         text,
  moved_by     uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);

create index if not exists idx_land_documents_land   on public.land_documents (land_id);
create index if not exists idx_land_custody_log_land on public.land_custody_log (land_id, moved_on desc);
create index if not exists idx_land_properties_live  on public.land_properties (custody) where archived = false;

alter table public.land_properties  enable row level security;
alter table public.land_documents   enable row level security;
alter table public.land_custody_log enable row level security;

-- The bucket is private: a land registry is not something to leave on
-- a public URL. Reads go out as short-lived signed links from server
-- code that has already checked the role.
insert into storage.buckets (id, name, public)
values ('land-docs', 'land-docs', false)
on conflict (id) do nothing;

notify pgrst, 'reload schema';

-- ── The switcher's own constraint ─────────────────────────────────
--
-- profiles.active_department carries a CHECK that lists every
-- department by name, and the sidebar writes it when you click a tile.
-- Leaving 'land' out of it means the write fails and the switch hangs
-- on the old department — the exact bug from Nov 2026. Any future
-- department has to widen this too.
alter table public.profiles drop constraint if exists profiles_active_department_check;
alter table public.profiles add constraint profiles_active_department_check
  check (active_department = any (array[
    'production','finance','inventory','invoicing',
    'register','maintenance','salary','vehicles','land'
  ]));

notify pgrst, 'reload schema';
