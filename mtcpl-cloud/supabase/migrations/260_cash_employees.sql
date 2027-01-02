-- ──────────────────────────────────────────────────────────────────
-- 260 — Cash employees: salary and advances handed over from the ledger
-- ──────────────────────────────────────────────────────────────────
-- Daksh, Jan 2027: a second Employees module behind the personal ledger.
-- Everybody in Employees is in it too, plus people who are paid only in
-- cash. Cash given for a month comes off what the bank pays that month.
--
-- ONE PERSON, ONE ROW. A cash person is a salary_employees row with
-- cash_only = true, not a copy in a second table that has to be kept in
-- step. So the advance is one balance by itself, and giving somebody a
-- bank account later is one switch.
--
-- Every reader on the BANK side leaves out cash_only people, and the
-- salary_payments rows marked cash_row (a cash person's month).
--
-- salary_cash_payments is its OWN table and not the ledger entry, because
-- the ledger has a button that deletes every entry (mig 174). What a man
-- was paid must survive that, so the link is ON DELETE SET NULL.
-- For the same reason a person with cash history cannot be deleted, only
-- marked as left (ON DELETE RESTRICT).
--
-- THE NET IS KEPT BY THE DATABASE from here on, for unpaid rows:
--   net = gross − PF − ESI − TDS + overtime − advance − other + bonus − cash
-- The app works out the same figure to show it. But cash can be confirmed
-- by the owner while the accountant is typing days on another screen, and
-- a net written from a minute-old copy would pay that cash a second time
-- through the bank. A trigger cannot be a minute old.
-- Checked before this was written: every existing row already fits it.
--
-- The functions are for the service-role client only. RLS is ENABLED with
-- NO policies on the new table, as on the other salary tables.
-- ──────────────────────────────────────────────────────────────────

alter table public.salary_employees add column if not exists cash_only boolean not null default false;
alter table public.salary_payments
  add column if not exists cash_paid numeric(12,2) not null default 0,
  add column if not exists cash_row  boolean       not null default false;

create table if not exists public.salary_cash_payments (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.salary_employees(id) on delete restrict,
  kind            text not null check (kind in ('salary', 'advance')),
  month           date,
  amount          numeric(12,2) not null check (amount > 0),
  given_on        date not null default ((now() at time zone 'Asia/Kolkata')::date),
  note            text,
  status          text not null default 'confirmed' check (status in ('pending', 'confirmed', 'rejected', 'cancelled')),
  ledger_entry_id uuid references public.personal_ledger_entries(id) on delete set null,
  advance_id      uuid references public.salary_advances(id) on delete set null,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  decided_by      uuid,
  decided_at      timestamptz,
  cancelled_by    uuid,
  cancelled_at    timestamptz,
  cancel_reason   text,
  check ((kind = 'salary') = (month is not null))
);
create index if not exists salary_cash_payments_employee_idx on public.salary_cash_payments (employee_id, month);
create index if not exists salary_cash_payments_entry_idx    on public.salary_cash_payments (ledger_entry_id);
create index if not exists salary_cash_payments_advance_idx  on public.salary_cash_payments (advance_id);
alter table public.salary_cash_payments enable row level security;
revoke all on public.salary_cash_payments from anon, authenticated;

-- ── The net of an unpaid row ────────────────────────────────────────
create or replace function public.salary_payment_net() returns trigger
language plpgsql set search_path = public as $$
begin
  -- A new row must not miss cash being written at this moment. An update
  -- needs no lock: paying cash touches the row, so one waits for the other.
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || new.employee_id, 0));
  end if;
  if new.status = 'draft' then
    select coalesce(sum(c.amount), 0) into new.cash_paid
      from salary_cash_payments c
     where c.employee_id = new.employee_id and c.month = new.month and c.kind = 'salary' and c.status = 'confirmed';
    new.net := round(new.gross - new.pf_amount - new.esi_amount - new.tds_amount + new.ot_amount
                     - new.advance - new.other_deduction + new.addition - new.cash_paid, 2);
  end if;
  return new;
end $$;
drop trigger if exists salary_payment_net on public.salary_payments;
create trigger salary_payment_net before insert or update on public.salary_payments
  for each row execute function public.salary_payment_net();

-- ── May cash still be given for this month? ─────────────────────────
-- Not once its batch went to the owner: that total is what gets approved
-- and then paid by the bank.
create or replace function public.ledger_cash_month_open(p_employee uuid, p_month date) returns void
language plpgsql set search_path = public as $$
declare r record; v_sent timestamptz;
begin
  select status, batch_id, cash_row into r from salary_payments where employee_id = p_employee and month = p_month;
  if not found then return; end if;
  if r.status = 'paid' then raise exception 'that month''s salary is already paid'; end if;
  if r.batch_id is not null then
    -- FOR SHARE: sending the batch waits for this, and then sees the new total.
    select sent_at into v_sent from salary_batches where id = r.batch_id for share;
    if v_sent is not null then raise exception 'that month''s salary was already sent to be paid by the bank'; end if;
  end if;
end $$;

-- ── A month after its cash changed ──────────────────────────────────
-- Writing the row makes the trigger work it out again. A cash person's
-- month has no batch to be marked paid in, so it is paid when nothing of
-- it is left, and open again when something is.
create or replace function public.ledger_cash_settle(p_employee uuid, p_month date, p_by uuid) returns void
language plpgsql set search_path = public as $$
begin
  update salary_payments set status = 'draft', paid_at = null, paid_by = null
   where employee_id = p_employee and month = p_month and (status = 'draft' or cash_row);
  update salary_payments set status = 'paid', paid_at = now(), paid_by = p_by
   where employee_id = p_employee and month = p_month and cash_row and gross > 0 and net = 0;
end $$;

create or replace function public.ledger_cash_apply(p_cash uuid, p_by uuid) returns void
language plpgsql set search_path = public as $$
declare c salary_cash_payments; v_adv uuid;
begin
  select * into c from salary_cash_payments where id = p_cash;
  if c.kind = 'advance' then
    insert into salary_advances (employee_id, amount, given_on, method, note, created_by)
    values (c.employee_id, c.amount, c.given_on, 'cash', c.note, c.created_by) returning id into v_adv;
    update salary_cash_payments set advance_id = v_adv where id = c.id;
  else
    perform ledger_cash_settle(c.employee_id, c.month, p_by);
  end if;
end $$;

-- ── Pay somebody from the office account ────────────────────────────
-- p_seen is how many cash payments of this person the screen knew about.
-- A second press, or a second person paying the same man, is refused.
-- p_gross is a cash person's pay for the month, for the first time
-- something is paid towards it.
create or replace function public.ledger_cash_pay(
  p_employee uuid, p_kind text, p_month date, p_amount numeric, p_note text, p_ledger_note text,
  p_by uuid, p_pending boolean, p_seen integer, p_gross numeric
) returns uuid
language plpgsql set search_path = public as $$
declare v_entry uuid; v_cash uuid; v_status text := case when p_pending then 'pending' else 'confirmed' end; v_only boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || p_employee, 0));
  select cash_only into v_only from salary_employees where id = p_employee;
  if not found then raise exception 'this employee is no longer here'; end if;
  if (select count(*) from salary_cash_payments where employee_id = p_employee) <> p_seen then
    raise exception 'something was paid to this person a moment ago. Check it and try again';
  end if;
  if p_kind = 'salary' then
    perform ledger_cash_month_open(p_employee, p_month);
    if v_only then
      insert into salary_payments (employee_id, month, gross, status, cash_row, created_by)
      values (p_employee, p_month, coalesce(p_gross, 0), 'draft', true, p_by)
      on conflict (employee_id, month) do nothing;
    end if;
  end if;
  insert into personal_ledger_entries (account, direction, amount, counterparty, note, status, requires_approval, created_by)
  values ('office', 'pay', p_amount, 'EMPLOYEE', p_ledger_note, v_status, p_pending, p_by) returning id into v_entry;
  insert into salary_cash_payments (employee_id, kind, month, amount, note, status, ledger_entry_id, created_by)
  values (p_employee, p_kind, case when p_kind = 'salary' then p_month end, p_amount, nullif(p_note, ''), v_status, v_entry, p_by)
  returning id into v_cash;
  if not p_pending then perform ledger_cash_apply(v_cash, p_by); end if;
  return v_cash;
end $$;

-- ── The owner approves or rejects what the manager entered ──────────
create or replace function public.ledger_cash_decide(p_entry uuid, p_approve boolean, p_by uuid) returns void
language plpgsql set search_path = public as $$
declare c salary_cash_payments; v_emp uuid;
begin
  select employee_id into v_emp from salary_cash_payments where ledger_entry_id = p_entry;
  if not found then raise exception 'this entry is no longer here'; end if;
  perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || v_emp, 0));
  select * into c from salary_cash_payments where ledger_entry_id = p_entry and status = 'pending' for update;
  if not found then raise exception 'this entry was already approved or rejected'; end if;
  if p_approve then
    if c.kind = 'salary' then perform ledger_cash_month_open(c.employee_id, c.month); end if;
    update personal_ledger_entries set status = 'confirmed', approved_by = p_by, approved_at = now() where id = p_entry;
    update salary_cash_payments set status = 'confirmed', decided_by = p_by, decided_at = now() where id = c.id;
    perform ledger_cash_apply(c.id, p_by);
  else
    update personal_ledger_entries set status = 'rejected', rejected_by = p_by, rejected_at = now() where id = p_entry;
    update salary_cash_payments set status = 'rejected', decided_by = p_by, decided_at = now() where id = c.id;
  end if;
end $$;

-- ── Entered by mistake ──────────────────────────────────────────────
-- Everything that came of one ledger entry, and the entry itself. Refused
-- once the bank's part was worked out with it, or the advance was cut.
create or replace function public.ledger_cash_cancel(p_entry uuid, p_by uuid, p_reason text) returns void
language plpgsql set search_path = public as $$
declare c salary_cash_payments; r record; v_sent timestamptz; v_emp uuid; v_given numeric; v_cut numeric;
begin
  select employee_id into v_emp from salary_cash_payments where ledger_entry_id = p_entry limit 1;
  if not found then raise exception 'this payment is no longer on the ledger'; end if;
  perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || v_emp, 0));
  for c in select * from salary_cash_payments where ledger_entry_id = p_entry and status in ('pending', 'confirmed') for update loop
    if c.status = 'confirmed' and c.kind = 'salary' then
      select status, batch_id, cash_row into r from salary_payments where employee_id = c.employee_id and month = c.month;
      if found and not r.cash_row then
        if r.status = 'paid' then raise exception 'the bank salary of that month is already paid'; end if;
        select sent_at into v_sent from salary_batches where id = r.batch_id for share;
        if v_sent is not null then raise exception 'that month''s salary was already sent to be paid by the bank. Send the batch back first'; end if;
      end if;
    end if;
    if c.advance_id is not null then
      select coalesce(sum(amount), 0) into v_given from salary_advances where employee_id = c.employee_id and cancelled_at is null;
      select coalesce(sum(advance), 0) into v_cut from salary_payments where employee_id = c.employee_id;
      if v_given - c.amount < v_cut then raise exception 'part of this advance is already cut from a salary'; end if;
      update salary_advances set cancelled_at = now(), cancelled_by = p_by, cancel_reason = p_reason where id = c.advance_id and cancelled_at is null;
    end if;
    update salary_cash_payments set status = 'cancelled', cancelled_by = p_by, cancelled_at = now(), cancel_reason = p_reason where id = c.id;
    if c.kind = 'salary' then perform ledger_cash_settle(c.employee_id, c.month, p_by); end if;
  end loop;
  delete from personal_ledger_entries where id = p_entry;
end $$;

-- ── Cash above the month's pay becomes an advance ───────────────────
-- A daily man is paid before his days are counted. The newest payment is
-- split, so that what hangs on a ledger entry still adds up to the entry.
create or replace function public.ledger_cash_extra(p_row uuid, p_by uuid) returns numeric
language plpgsql set search_path = public as $$
declare r record; c salary_cash_payments; v_emp uuid; v_extra numeric; v_left numeric; v_take numeric; v_adv uuid; v_note text;
begin
  select employee_id into v_emp from salary_payments where id = p_row;
  if not found then raise exception 'this person is no longer in this month'; end if;
  perform pg_advisory_xact_lock(hashtextextended('salary-cash ' || v_emp, 0));
  select p.*, e.salary_type into r from salary_payments p join salary_employees e on e.id = p.employee_id where p.id = p_row;
  perform ledger_cash_month_open(r.employee_id, r.month);
  if r.salary_type = 'variable' and r.attendance_days is null then raise exception 'enter the days first'; end if;
  v_extra := least(-r.net, r.cash_paid);
  if v_extra <= 0 then raise exception 'nothing was paid above the salary'; end if;
  v_left := v_extra;
  v_note := 'Cash paid above ' || to_char(r.month, 'FMMonth YYYY') || ' salary';
  for c in select * from salary_cash_payments
            where employee_id = r.employee_id and month = r.month and kind = 'salary' and status = 'confirmed'
            order by created_at desc for update loop
    exit when v_left <= 0;
    v_take := least(v_left, c.amount);
    insert into salary_advances (employee_id, amount, given_on, method, note, created_by)
    values (c.employee_id, v_take, c.given_on, 'cash', v_note, coalesce(p_by, c.created_by)) returning id into v_adv;
    if v_take = c.amount then
      update salary_cash_payments set kind = 'advance', month = null, advance_id = v_adv where id = c.id;
    else
      update salary_cash_payments set amount = amount - v_take where id = c.id;
      insert into salary_cash_payments (employee_id, kind, amount, given_on, note, status, ledger_entry_id, advance_id, created_by, created_at, decided_by, decided_at)
      values (c.employee_id, 'advance', v_take, c.given_on, v_note, 'confirmed', c.ledger_entry_id, v_adv, c.created_by, c.created_at, c.decided_by, c.decided_at);
    end if;
    v_left := v_left - v_take;
  end loop;
  perform ledger_cash_settle(r.employee_id, r.month, p_by);
  return v_extra;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'salary_payment_net()', 'ledger_cash_month_open(uuid,date)', 'ledger_cash_settle(uuid,date,uuid)', 'ledger_cash_apply(uuid,uuid)',
    'ledger_cash_pay(uuid,text,date,numeric,text,text,uuid,boolean,integer,numeric)', 'ledger_cash_decide(uuid,boolean,uuid)',
    'ledger_cash_cancel(uuid,uuid,text)', 'ledger_cash_extra(uuid,uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

notify pgrst, 'reload schema';

-- Rollback (only while nobody was paid in cash through it):
-- drop trigger salary_payment_net on public.salary_payments;
-- drop function public.ledger_cash_extra(uuid,uuid), public.ledger_cash_cancel(uuid,uuid,text), public.ledger_cash_decide(uuid,boolean,uuid),
--   public.ledger_cash_pay(uuid,text,date,numeric,text,text,uuid,boolean,integer,numeric), public.ledger_cash_apply(uuid,uuid),
--   public.ledger_cash_settle(uuid,date,uuid), public.ledger_cash_month_open(uuid,date), public.salary_payment_net();
-- drop table public.salary_cash_payments;
-- alter table public.salary_payments drop column cash_paid, drop column cash_row;
-- alter table public.salary_employees drop column cash_only;
