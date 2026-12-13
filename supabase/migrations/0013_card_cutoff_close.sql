-- Card cutoff, card liability account, and a month close tied to the journal.
--
-- Cutoff: a card charge is an expense of the month it was made in, not of
-- the month the statement is printed. A statement dated 23.11 therefore
-- becomes two entries: charges of 23.10–31.10 dated 31.10, and charges of
-- 01.11–22.11 dated 23.11. Charges older than the first month run here
-- (card_cutoff.start) are booked on that day, and a charge whose month is
-- already closed is booked in the statement's month.
--
-- Card liability: until the bank debits the statement (LSV), the charges are
-- owed to the card issuer. 5889 was a personnel expense account and is wrong
-- for that; 2110 is a short-term liability towards the bank.
--   charges:      Dr expense / Dr 1171 input VAT / Dr 6940 fees  /  Cr 2110
--   LSV debit:    Dr 2110 / Cr 1020

-- ---------- 2110 card liability ----------
insert into accounts (entity_id, number, name, class, currency)
select e.id, '2110', 'Carte de crédit BCBE (Viseca)', 'liability', 'CHF'
  from entities e
 where e.code = 'SA'
   and not exists (select 1 from accounts a where a.entity_id = e.id and a.number = '2110');

update settings
   set value = jsonb_set(value, '{clearing}', '"2110"')
 where key = 'card_accounts';

insert into settings (key, value) values
  ('card_cutoff', '{"basis": "transaction_month", "start": "2026-10-01"}'::jsonb)
on conflict (key) do nothing;

-- ---------- link to the parallel-run books ----------
-- The AbaNinja document number the entry was keyed under: the trail between
-- the two ledgers while both run. Set while the entry is a draft, just before
-- posting.
alter table journal_entries add column if not exists external_ref text;

-- ---------- month close record ----------
-- One row per closed month: who closed it, when, and why with open lines.
-- Reopening deletes the row; the audit log keeps the history.
create table if not exists month_closes (
  period text primary key check (period ~ '^\d{4}-\d{2}$'),
  closed_by uuid references profiles (id) default auth.uid(),
  closed_at timestamptz not null default now(),
  unmatched_lines integer not null default 0,
  override_reason text,
  card_entries text[] not null default '{}'
);

alter table month_closes enable row level security;
create policy "month_closes: read" on month_closes for select to authenticated
  using (is_finance() or can_read_books());
create policy "month_closes: finance write" on month_closes for all to authenticated
  using (is_finance()) with check (is_finance());

create trigger audit_month_closes after insert or update or delete on month_closes
  for each row execute function public.audit_trigger();

create index if not exists statement_lines_txn_date_idx on statement_lines (txn_date);

-- Which entry booked each card charge: the trail from a charge to the books,
-- and what keeps a charge from being booked twice when entries are
-- regenerated. Deleting a draft frees its lines.
alter table statement_lines
  add column if not exists journal_entry_id uuid references journal_entries (id) on delete set null;
create index if not exists statement_lines_journal_entry_idx on statement_lines (journal_entry_id);

-- Deleting a draft cascades to its lines, and by then the entry row is gone:
-- the line guard read that as "not a draft" and refused, so no draft could be
-- deleted. A line whose entry no longer exists may go (only drafts can be
-- deleted at all, see guard_journal_entries).
create or replace function public.guard_journal_lines()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_entry uuid := coalesce(new.entry_id, old.entry_id);
  v_status je_status;
  v_entity uuid;
begin
  select status, entity_id into v_status, v_entity from journal_entries where id = v_entry;
  if tg_op = 'DELETE' and not found then
    return old;
  end if;
  if v_status is distinct from 'draft' then
    raise exception 'Entry is % — its lines cannot change. Reverse it instead.', v_status;
  end if;
  if tg_op = 'UPDATE' and new.entry_id <> old.entry_id then
    raise exception 'A line cannot move to another entry';
  end if;
  if tg_op <> 'DELETE' then
    if not exists (select 1 from accounts a where a.id = new.account_id and a.entity_id = v_entity) then
      raise exception 'Account belongs to another entity';
    end if;
    return new;
  end if;
  return old;
end;
$$;

-- The single-entry link on the import is replaced by the line-level link.
update card_statement_imports set journal_entry_id = null where journal_entry_id is not null;
delete from journal_entries where source = 'card' and status = 'draft';
