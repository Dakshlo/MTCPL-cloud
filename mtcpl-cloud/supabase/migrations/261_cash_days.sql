-- ──────────────────────────────────────────────────────────────────
-- 261 — Days of attendance, entered while paying salary in cash
-- ──────────────────────────────────────────────────────────────────
-- Daksh, 2 Jan 2027: "when we pay salary in cash thing it should give
-- option to add days of attendance so it can calculate itself."
--
-- Until now only somebody paid ONLY in cash had their days entered on the
-- ledger side; everybody else waited for the office. Now the Pay box takes
-- them for anybody.
--
-- WHERE THE DAYS GO. There is one salary row per person and month, and it
-- keeps the days. Two cases have no right place on it:
--   · the office has not started that month, so there is no row. Making one
--     here would put a row without a batch in front of every bank-side
--     screen and file, which would then have to leave it out;
--   · the month is still running. 12 days on the 15th are 12 days SO FAR.
--     On the office's row they would look like the whole month, and the
--     person would be paid 12 days by the bank.
-- Both wait in salary_cash_days. Only days saved once the month was over
-- are copied when the office starts it (prepareSalaryBatchAction).
--
-- ONE CALL. Paying used to be up to ten requests one after another (read
-- the row, make it, read it again, save, settle, read, pay), and could stop
-- half way: days saved, payment refused. ledger_cash_salary does all of it
-- in one transaction. ledger_cash_pay (mig 260) is unchanged and does the
-- paying; nothing is overloaded.
--
-- The figures (gross, PF, ESI, TDS) are worked out by the server in
-- payFigures, as everywhere else, and handed over in p_row. The net is
-- still worked out by the trigger of mig 260.
-- ──────────────────────────────────────────────────────────────────

create table if not exists public.salary_cash_days (
  employee_id     uuid not null references public.salary_employees(id) on delete cascade,
  month           date not null,
  attendance_days numeric(5,2) check (attendance_days between 0 and 31),
  absent_days     numeric(5,2) check (absent_days between 0 and 31),
  saved_by        uuid,
  saved_at        timestamptz not null default now(),
  primary key (employee_id, month)
);
alter table public.salary_cash_days enable row level security;
revoke all on public.salary_cash_days from anon, authenticated;

-- p_row: days or absent, gross, pf, esi, tds; advance for a month settled
-- in cash; whole = true once the month is over.
create or replace function public.ledger_cash_month_save(p_employee uuid, p_month date, p_row jsonb, p_by uuid) returns void
language plpgsql set search_path = public as $$
declare r salary_payments; v_only boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || p_employee, 0));
  select cash_only into v_only from salary_employees where id = p_employee;
  if not found then raise exception 'this employee is no longer here'; end if;
  if v_only then
    insert into salary_payments (employee_id, month, gross, status, cash_row, created_by)
    values (p_employee, p_month, 0, 'draft', true, p_by)
    on conflict (employee_id, month) do nothing;
  end if;
  select * into r from salary_payments where employee_id = p_employee and month = p_month for update;
  -- The office's row: not once it is paid or on its way to the bank.
  if not coalesce(r.cash_row, false) then perform ledger_cash_month_open(p_employee, p_month); end if;

  if r.id is not null and (r.cash_row or coalesce((p_row->>'whole')::boolean, false)) then
    update salary_payments set
      attendance_days = case when p_row ? 'days'   then (p_row->>'days')::numeric   else attendance_days end,
      absent_days     = case when p_row ? 'absent' then (p_row->>'absent')::numeric else absent_days end,
      gross      = (p_row->>'gross')::numeric,
      pf_amount  = (p_row->>'pf')::numeric,
      esi_amount = (p_row->>'esi')::numeric,
      tds_amount = (p_row->>'tds')::numeric,
      -- The office decides what is cut from a salary it pays.
      advance    = case when cash_row then coalesce((p_row->>'advance')::numeric, advance) else advance end
     where id = r.id;
    perform ledger_cash_settle(p_employee, p_month, p_by);
    delete from salary_cash_days where employee_id = p_employee and month = p_month;
  else
    insert into salary_cash_days (employee_id, month, attendance_days, absent_days, saved_by)
    values (p_employee, p_month, (p_row->>'days')::numeric, (p_row->>'absent')::numeric, p_by)
    on conflict (employee_id, month) do update
      set attendance_days = excluded.attendance_days, absent_days = excluded.absent_days, saved_by = excluded.saved_by, saved_at = now();
  end if;
end $$;

-- Days and the payment together, or neither. p_row null: days as they are.
create or replace function public.ledger_cash_salary(
  p_employee uuid, p_month date, p_row jsonb, p_amount numeric, p_note text, p_ledger_note text,
  p_by uuid, p_pending boolean, p_seen integer, p_gross numeric
) returns uuid
language plpgsql set search_path = public as $$
begin
  if p_row is not null then perform ledger_cash_month_save(p_employee, p_month, p_row, p_by); end if;
  if coalesce(p_amount, 0) <= 0 then return null; end if;
  return ledger_cash_pay(p_employee, 'salary', p_month, p_amount, p_note, p_ledger_note, p_by, p_pending, p_seen, p_gross);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'ledger_cash_month_save(uuid,date,jsonb,uuid)',
    'ledger_cash_salary(uuid,date,jsonb,numeric,text,text,uuid,boolean,integer,numeric)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Rollback:
-- drop function public.ledger_cash_salary(uuid,date,jsonb,numeric,text,text,uuid,boolean,integer,numeric), public.ledger_cash_month_save(uuid,date,jsonb,uuid);
-- drop table public.salary_cash_days;
