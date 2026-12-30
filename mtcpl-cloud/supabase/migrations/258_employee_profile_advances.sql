-- ──────────────────────────────────────────────────────────────────
-- 258 — Employee profile: advances, absent days, permanent code, photo
-- ──────────────────────────────────────────────────────────────────
-- Daksh, Dec 2026: open a person and see everything about them, give an
-- advance there, cut all or part of it from their pay, cut absent days
-- from a fixed salary, and print an ID card.
--
-- ADVANCES. salary_advances holds only what was GIVEN. What has come back
-- is salary_payments.advance, which has existed since mig 189. The balance
-- is one minus the other and is never stored, so removing a person from a
-- batch, deleting the batch or marking it not paid puts the money back on
-- its own. A wrong entry is cancelled, not deleted: it stays readable.
--
-- ABSENT DAYS are a column of their own and not attendance_days. For a
-- daily man 26 means 26 days' pay; for a fixed one it would mean 26 days
-- CUT. One column with two opposite meanings is a wrong salary waiting for
-- somebody to be switched from one kind to the other.
--
-- emp_code is given once and never reused, because it is printed on a card
-- in somebody's pocket. card_token is what the card's QR carries: random,
-- so that a card cannot be made up by counting.
--
-- RLS is ENABLED with NO policies, as on the other salary tables: only the
-- service-role client reaches these, and the app checks SALARY_ROLES.
-- ──────────────────────────────────────────────────────────────────

create sequence if not exists public.salary_emp_code_seq;
revoke all on sequence public.salary_emp_code_seq from anon, authenticated;
grant usage, select on sequence public.salary_emp_code_seq to service_role;

alter table public.salary_employees
  add column if not exists emp_code        text,
  add column if not exists card_token      text,
  add column if not exists photo_path      text,
  add column if not exists blood_group     text,
  add column if not exists emergency_phone text;

-- Oldest entry first, so EMP-0001 is the first person ever added.
with numbered as (
  select id, row_number() over (order by created_at, name, id) as n
  from public.salary_employees where emp_code is null
)
update public.salary_employees e
   set emp_code = 'EMP-' || lpad(numbered.n::text, 4, '0'),
       card_token = substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
  from numbered where numbered.id = e.id;

select setval('public.salary_emp_code_seq', greatest((select count(*) from public.salary_employees), 1));

alter table public.salary_employees
  alter column emp_code   set default 'EMP-' || lpad(nextval('public.salary_emp_code_seq')::text, 4, '0'),
  alter column emp_code   set not null,
  alter column card_token set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  alter column card_token set not null;
create unique index if not exists salary_employees_emp_code_key   on public.salary_employees (emp_code);
create unique index if not exists salary_employees_card_token_key on public.salary_employees (card_token);

alter table public.salary_payments
  add column if not exists absent_days numeric
  check (absent_days is null or (absent_days >= 0 and absent_days <= 31));

create table if not exists public.salary_advances (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.salary_employees(id) on delete cascade,
  amount        numeric(12,2) not null check (amount > 0),
  given_on      date not null,
  method        text not null default 'cash' check (method in ('cash', 'bank')),
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid,
  cancel_reason text
);
create index if not exists salary_advances_employee_idx on public.salary_advances (employee_id);
alter table public.salary_advances enable row level security;

insert into storage.buckets (id, name, public)
values ('employee-photos', 'employee-photos', false)
on conflict (id) do nothing;

-- Rollback:
-- drop table public.salary_advances;
-- alter table public.salary_payments drop column absent_days;
-- alter table public.salary_employees drop column emp_code, drop column card_token,
--   drop column photo_path, drop column blood_group, drop column emergency_phone;
-- drop sequence public.salary_emp_code_seq;
