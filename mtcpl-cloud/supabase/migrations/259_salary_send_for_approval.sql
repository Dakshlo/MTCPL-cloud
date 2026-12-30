-- ──────────────────────────────────────────────────────────────────
-- 259 — Sending a salary batch for approval, and employee numbers
--       that are not in order
-- ──────────────────────────────────────────────────────────────────
-- Daksh, 31 Dec 2026: "once we add days it directly sends for approval,
-- the accountant will be confused. Give a button Send for approval … and
-- once it is in approval they cannot change anything."
--
-- SENT. A batch was "waiting for the owner" from the moment it was made,
-- because approved_at IS NULL was all there was to go by. sent_at is the
-- accountant saying it is ready. The states are now:
--     sent_at null                      being filled, open to change
--     sent_at set, approved_at null     with the owner, locked
--     approved_at set                   approved, still locked
-- Sending it back to be corrected clears both, and leaves sent_back_at with
-- what the owner wrote, or the accountant finds the batch open again and
-- does not know why. Sending it again clears those.
--
-- An approved batch counts as sent, so old ones are filled in. There is no
-- unapproved batch today, so nobody's half-filled one is touched by this.
--
-- EMPLOYEE NUMBERS were EMP-0001, EMP-0002 … He does not want them to run
-- in order. They come from the same sequence, stirred: multiplying by a
-- number that shares no factor with 900000 visits every value from 100000
-- to 999999 once before any comes back, so two people can never get the
-- same one, even when a hundred are imported in a single statement. A
-- random number would need a retry for that.
--
-- They are not secret and need not be: what the card's QR carries is
-- card_token, which is random and is NOT changed here. A card downloaded
-- before today still scans; only the number printed on it is the old one.
-- ──────────────────────────────────────────────────────────────────

alter table public.salary_batches
  add column if not exists sent_at timestamptz,
  add column if not exists sent_by uuid,
  add column if not exists sent_back_at timestamptz,
  add column if not exists sent_back_note text;

update public.salary_batches
   set sent_at = approved_at, sent_by = approved_by
 where approved_at is not null and sent_at is null;

alter table public.salary_employees
  alter column emp_code set default (100000 + (nextval('public.salary_emp_code_seq') * 611953 + 271828) % 900000)::text;

-- The number each one already had, put through the same stirring.
update public.salary_employees
   set emp_code = (100000 + (substr(emp_code, 5)::bigint * 611953 + 271828) % 900000)::text
 where emp_code like 'EMP-%';

notify pgrst, 'reload schema';

-- Rollback:
-- alter table public.salary_batches drop column sent_at, drop column sent_by,
--   drop column sent_back_at, drop column sent_back_note;
-- (the old numbers are not kept; card_token is what a card is known by)
