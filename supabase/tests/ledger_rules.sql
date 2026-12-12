-- Ledger rule tests. Run on a database with stubs + migrations + seeds applied:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/ledger_rules.sql
-- Each "expect error" block raises if the forbidden action succeeds.
\set ON_ERROR_STOP 1
begin;

-- two finance users: Zhen (admin) prepares, Marylène (finance) reviews
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'zhen@test'),
  ('00000000-0000-0000-0000-00000000000b', 'marylene@test'),
  ('00000000-0000-0000-0000-00000000000c', 'auditor@test'),
  ('00000000-0000-0000-0000-00000000000d', 'employee@test');
update profiles set role = 'admin'   where id = '00000000-0000-0000-0000-00000000000a';
update profiles set role = 'finance' where id = '00000000-0000-0000-0000-00000000000b';
update profiles set role = 'auditor' where id = '00000000-0000-0000-0000-00000000000c';

insert into accounts (entity_id, number, name, class)
select id, n, nm, swiss_account_class(n) from entities,
  (values ('1020','Banque A'), ('6500','Matériel de bureau'), ('1740','Logiciels développés en interne'),
          ('3611','Produit pour production interne')) v(n, nm)
 where code = 'SA';

create function pg_temp.as_user(u text) returns void language sql as
  $$ select set_config('request.jwt.claim.sub', u, true), set_config('role', 'authenticated', true) $$;
create function pg_temp.expect_error(sql text, needle text) returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    if position(needle in sqlerrm) = 0 then
      raise exception 'expected error containing "%", got "%"', needle, sqlerrm;
    end if;
    raise notice 'ok: % -> %', needle, sqlerrm;
    return;
  end;
  raise exception 'expected error "%" but statement succeeded: %', needle, sql;
end $$;

-- Zhen drafts a manual entry
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
with e as (
  insert into journal_entries (entity_id, entry_date, description, source)
  select id, '2026-10-15', 'Office supplies', 'manual' from entities where code = 'SA'
  returning id
) insert into t_ids select 'e1', id from e;

insert into journal_lines (entry_id, line_no, account_id, debit_cents)
select (select id from t_ids where k = 'e1'), 1, id, 10000 from accounts where number = '6500';
insert into journal_lines (entry_id, line_no, account_id, credit_cents)
select (select id from t_ids where k = 'e1'), 2, id, 9000 from accounts where number = '1020';

-- 1. unbalanced entries do not post
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select post_journal_entry((select id from t_ids where k='e1'))$$, 'does not balance');
update journal_lines set credit_cents = 10000 where entry_id = (select id from t_ids where k='e1') and line_no = 2;

-- 2. the preparer cannot post a manual entry (four-eyes)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select post_journal_entry((select id from t_ids where k='e1'))$$, 'Four-eyes');

-- 3. a plain UPDATE cannot post (bypassing the checks)
select pg_temp.expect_error($$update journal_entries set status='posted', hash=repeat('0',64) where id=(select id from t_ids where k='e1')$$, 'post_journal_entry');

-- 4. Marylène posts it
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select post_journal_entry((select id from t_ids where k='e1')) as posted_no \gset
\echo posted :posted_no

-- 5. posted entries are frozen
select pg_temp.expect_error($$update journal_entries set description='changed' where id=(select id from t_ids where k='e1')$$, 'cannot be changed');
select pg_temp.expect_error($$update journal_lines set debit_cents=1 where entry_id=(select id from t_ids where k='e1') and line_no=1$$, 'cannot change');
select pg_temp.expect_error($$delete from journal_entries where id=(select id from t_ids where k='e1')$$, 'Only draft');
select pg_temp.expect_error($$update journal_entries set status='reversed', reversed_by=id where id=(select id from t_ids where k='e1')$$, 'cannot be changed');

-- 6. the hash chain verifies
do $$ begin
  if exists (select 1 from verify_ledger_chain((select id from entities where code='SA'))) then
    raise exception 'hash chain should verify';
  end if;
end $$;

-- 7. reversal mirrors the entry and nets to zero
select reverse_journal_entry((select id from t_ids where k='e1'), '2026-10-20', 'wrong account') as rev_no \gset
\echo reversed by :rev_no
do $$ begin
  if (select status from journal_entries where id=(select id from t_ids where k='e1')) <> 'reversed' then
    raise exception 'original should be reversed';
  end if;
  if exists (select 1 from trial_balance((select id from entities where code='SA'), '2026-10-01', '2026-10-31') where closing_cents <> 0) then
    raise exception 'reversal should net to zero';
  end if;
end $$;

-- 8. closed period refuses postings; only admin reopens
select close_period((select id from entities where code='SA'), '2026-09', 'Q3 close');
with e as (
  insert into journal_entries (entity_id, entry_date, description, source)
  select id, '2026-09-30', 'Capitalisation Q3', 'timesheet' from entities where code = 'SA' returning id
) insert into t_ids select 'e2', id from e;
insert into journal_lines (entry_id, line_no, account_id, debit_cents)
select (select id from t_ids where k='e2'), 1, id, 13165044 from accounts where number = '1740';
insert into journal_lines (entry_id, line_no, account_id, credit_cents)
select (select id from t_ids where k='e2'), 2, id, 13165044 from accounts where number = '3611';
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.expect_error($$select post_journal_entry((select id from t_ids where k='e2'))$$, 'closed');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$select reopen_period((select id from entities where code='SA'), '2026-09', 'late invoice')$$, 'Only an admin');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select reopen_period((select id from entities where code='SA'), '2026-09', 'late invoice');
-- prepared by Marylène, so Zhen posts it
select post_journal_entry((select id from t_ids where k='e2'));

-- 9. trial balance for Q3 shows the capitalisation
do $$ begin
  if (select closing_cents from trial_balance((select id from entities where code='SA'), '2026-07-01', '2026-09-30') where number='1740') <> 13165044 then
    raise exception 'trial balance wrong';
  end if;
end $$;

-- 10. vouchers cannot be deleted or swapped
insert into documents (entity_id, filename, location, sha256)
select id, 'inv.pdf', 'drive/item/1', repeat('a', 64) from entities where code = 'SA';
-- through the API: RLS has no delete policy, so nothing is deleted
delete from documents where filename = 'inv.pdf';
do $$ begin
  if not exists (select 1 from documents where filename = 'inv.pdf') then raise exception 'voucher deleted via API'; end if;
end $$;
-- even with the service role (bypasses RLS) the trigger refuses
reset role;
select pg_temp.expect_error($$delete from documents where filename='inv.pdf'$$, 'retained');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.expect_error($$update documents set sha256=repeat('b',64) where filename='inv.pdf'$$, 'cannot be changed');

-- 11. auditor reads but cannot write; employee sees nothing
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
do $$ begin
  if (select count(*) from journal_entries) < 3 then raise exception 'auditor should read entries'; end if;
end $$;
select pg_temp.expect_error($$insert into journal_entries (entity_id, entry_date) select id, '2026-10-01' from entities limit 1$$, 'row-level security');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
do $$ begin
  if (select count(*) from journal_entries) <> 0 then raise exception 'employee must not see the books'; end if;
end $$;

\echo ALL LEDGER RULE TESTS PASSED
rollback;
