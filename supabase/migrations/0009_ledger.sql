-- =========================================================
-- 0009_ledger.sql — double-entry general ledger
--
--   Entities (LOXO SA in CHF, LOXO GmbH in EUR), chart of
--   accounts, fiscal periods, journal entries and lines,
--   documents, FX rates, projects.
--
--   Rules enforced by the database, not by the app:
--   * a posted entry balances (debit = credit) and has >= 2 lines
--   * a posted entry is immutable; it can only be reversed
--   * nothing posts into a closed period
--   * judgement entries (manual, opening, timesheet, ...) need a
--     second person to post them (four-eyes)
--   * every posted entry carries a SHA-256 hash chained to the
--     previous one, so any later tampering is detectable
--   * documents are never deleted (10-year retention, OR 958f)
-- =========================================================

-- ---------- role helpers ----------
create or replace function public.is_auditor()
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'auditor' and active
  );
$$;

-- finance, admin, or the read-only auditor
create or replace function public.can_read_books()
returns boolean
language sql stable
security definer set search_path = public
as $$
  select public.is_finance() or public.is_auditor();
$$;

-- ---------- entities ----------
create table entities (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{2,10}$'),
  name text not null,
  country char(2) not null,
  base_currency char(3) not null,
  vat_number text,
  books_of_record text not null default 'app'
    check (books_of_record in ('app', 'abaninja', 'datev')),
  parent_id uuid references entities (id),
  ownership_pct numeric(5, 2),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- chart of accounts ----------
-- Swiss KMU/PME numbering: 1 assets, 2 liabilities (28/29 equity),
-- 3-8 income statement, 9 closing.
create type account_class as enum ('asset', 'liability', 'equity', 'pl', 'closing');

create or replace function public.swiss_account_class(p_number text)
returns account_class
language sql immutable
as $$
  select case
    when p_number like '1%' then 'asset'::account_class
    when p_number like '28%' or p_number like '29%' then 'equity'::account_class
    when p_number like '2%' then 'liability'::account_class
    when p_number like '9%' then 'closing'::account_class
    else 'pl'::account_class
  end;
$$;

create table accounts (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  number text not null check (number ~ '^[0-9]{3,6}$'),
  name text not null,
  class account_class not null,
  currency char(3),                 -- set for foreign-currency accounts (e.g. 1024 Banque EUR)
  vat_code text,                    -- default VAT code when coding to this account
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (entity_id, number)
);

create index accounts_entity_idx on accounts (entity_id, number);

-- ---------- fiscal periods ----------
-- A period with no row is open. Closing inserts/updates the row.
create table fiscal_periods (
  entity_id uuid not null references entities (id),
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  status text not null default 'open' check (status in ('open', 'closed')),
  closed_by uuid references profiles (id),
  closed_at timestamptz,
  note text,
  primary key (entity_id, period)
);

-- ---------- projects (grants, customer projects, internal work) ----------
create type work_allocation as enum (
  'external_project',      -- grant or customer project: cost stays in P&L, reported to funder
  'internal_development',  -- capitalisable own work (1740 / 3611)
  'management',            -- company management, not capitalised
  'other'                  -- holidays, training, admin overhead
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid references entities (id),
  code text not null unique,
  name text not null,
  client text,
  funder text,
  allocation work_allocation not null default 'other',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- documents (vouchers) ----------
-- The file itself stays in SharePoint (or Supabase storage). We keep where it
-- is and its SHA-256, so the voucher behind any entry can be proven unchanged.
create table documents (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid references entities (id),
  kind text not null default 'voucher',
  filename text not null,
  storage text not null default 'sharepoint' check (storage in ('sharepoint', 'supabase', 'external')),
  location text not null,           -- drive item uri / storage path
  web_url text,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint,
  uploaded_by uuid references profiles (id) default auth.uid(),
  uploaded_at timestamptz not null default now(),
  -- 10 full years after the end of the fiscal year (OR 958f, GeBüV, MWSTG 70)
  retain_until date not null default (date_trunc('year', now()) + interval '11 years' - interval '1 day')::date
);

create unique index documents_sha_entity_idx on documents (coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid), sha256);

create or replace function public.protect_documents()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Vouchers are retained for 10 years and cannot be deleted';
  end if;
  if new.sha256 <> old.sha256 or new.location <> old.location or new.storage <> old.storage then
    raise exception 'A voucher''s file and fingerprint cannot be changed; upload a new document instead';
  end if;
  return new;
end;
$$;

create trigger protect_documents before update or delete on documents
  for each row execute function public.protect_documents();

-- ---------- FX rates ----------
create table fx_rates (
  rate_date date not null,
  currency char(3) not null,
  base char(3) not null default 'CHF',
  rate numeric(18, 8) not null check (rate > 0),   -- units of base per 1 unit of currency
  source text not null default 'ECB',
  primary key (rate_date, currency, base)
);

-- ---------- journal ----------
create type je_status as enum ('draft', 'posted', 'reversed');
create type je_source as enum (
  'manual', 'opening', 'purchase', 'card', 'expense_claim', 'bank', 'ar_invoice',
  'payroll', 'timesheet', 'depreciation', 'fx_reval', 'consolidation', 'reversal'
);

create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  entry_no text unique,                      -- assigned at posting: SA-2026-000123
  entry_date date not null,
  period text generated always as (
    extract(year from entry_date)::integer::text || '-' || lpad(extract(month from entry_date)::integer::text, 2, '0')
  ) stored,
  description text not null default '',
  source je_source not null default 'manual',
  source_ref text,                           -- id of the import / purchase / claim it came from
  document_id uuid references documents (id),
  status je_status not null default 'draft',
  created_by uuid references profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  posted_by uuid references profiles (id),
  posted_at timestamptz,
  reversal_of uuid references journal_entries (id),
  reversed_by uuid references journal_entries (id),
  reversal_reason text,
  prev_hash text,
  hash text
);

create index journal_entries_entity_date_idx on journal_entries (entity_id, entry_date);
create index journal_entries_status_idx on journal_entries (status);
create index journal_entries_source_idx on journal_entries (source, source_ref);

create table journal_lines (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references journal_entries (id) on delete cascade,
  line_no integer not null default 1,
  account_id uuid not null references accounts (id),
  debit_cents bigint not null default 0 check (debit_cents >= 0),
  credit_cents bigint not null default 0 check (credit_cents >= 0),
  -- original currency, when the line is not in the entity's base currency
  currency char(3),
  fc_amount_cents bigint,
  fx_rate numeric(18, 8),
  vat_code text,
  cost_center_id uuid references cost_centers (id),
  project_id uuid references projects (id),
  description text not null default '',
  constraint journal_lines_one_side check (
    (debit_cents > 0 and credit_cents = 0) or (credit_cents > 0 and debit_cents = 0)
  )
);

create index journal_lines_entry_idx on journal_lines (entry_id);
create index journal_lines_account_idx on journal_lines (account_id);
create index journal_lines_project_idx on journal_lines (project_id);

-- Lines can change only while their entry is a draft.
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

create trigger guard_journal_lines before insert or update or delete on journal_lines
  for each row execute function public.guard_journal_lines();

-- Posted entries are frozen. The only allowed change is posted -> reversed,
-- and only from reverse_journal_entry() (it sets the reversed_by link).
create or replace function public.guard_journal_entries()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'Only draft entries can be deleted';
    end if;
    return old;
  end if;

  if old.status = 'draft' then
    -- a draft may not be marked posted by a plain update: posting goes
    -- through post_journal_entry(), which sets the hash
    if new.status = 'posted'
       and current_setting('loxo.posting', true) is distinct from old.id::text then
      raise exception 'Use post_journal_entry() to post';
    end if;
    if new.status = 'reversed' then
      raise exception 'A draft cannot be reversed; delete it instead';
    end if;
    return new;
  end if;

  if old.status = 'posted' and new.status = 'reversed'
     and new.reversed_by is not null
     and current_setting('loxo.reversing', true) = old.id::text
     and (new.entity_id, new.entry_no, new.entry_date, new.description, new.source,
          new.source_ref, new.document_id, new.posted_by, new.posted_at, new.hash, new.prev_hash)
         is not distinct from
         (old.entity_id, old.entry_no, old.entry_date, old.description, old.source,
          old.source_ref, old.document_id, old.posted_by, old.posted_at, old.hash, old.prev_hash) then
    return new;
  end if;

  raise exception 'Entry % is % and cannot be changed', coalesce(old.entry_no, old.id::text), old.status;
end;
$$;

create trigger guard_journal_entries before update or delete on journal_entries
  for each row execute function public.guard_journal_entries();

-- ---------- settings for posting ----------
insert into settings (key, value) values
  -- judgement entries: the preparer may not post them
  ('four_eyes_sources', '["manual","opening","timesheet","depreciation","fx_reval","consolidation"]'::jsonb)
on conflict (key) do nothing;

-- ---------- posting ----------
create table je_counters (
  entity_id uuid not null references entities (id),
  year integer not null,
  last_no integer not null default 0,
  primary key (entity_id, year)
);

create or replace function public.is_period_open(p_entity uuid, p_period text)
returns boolean
language sql stable
security definer set search_path = public
as $$
  select coalesce((select status = 'open' from fiscal_periods
                   where entity_id = p_entity and period = p_period), true);
$$;

create or replace function public.post_journal_entry(p_entry uuid)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  e journal_entries%rowtype;
  v_debit bigint;
  v_credit bigint;
  v_lines integer;
  v_four_eyes jsonb;
  v_year integer;
  v_no integer;
  v_code text;
  v_entry_no text;
  v_prev text;
  v_payload text;
  v_hash text;
begin
  if not public.is_finance() then
    raise exception 'Finance role required to post';
  end if;

  select * into e from journal_entries where id = p_entry for update;
  if not found then raise exception 'Entry not found'; end if;
  if e.status <> 'draft' then raise exception 'Entry is already %', e.status; end if;

  if not public.is_period_open(e.entity_id, e.period) then
    raise exception 'Period % is closed', e.period;
  end if;

  select coalesce(sum(debit_cents), 0), coalesce(sum(credit_cents), 0), count(*)
    into v_debit, v_credit, v_lines
    from journal_lines where entry_id = p_entry;
  if v_lines < 2 then raise exception 'An entry needs at least two lines'; end if;
  if v_debit <> v_credit then
    raise exception 'Entry does not balance: debit % <> credit %', v_debit, v_credit;
  end if;
  if exists (select 1 from journal_lines l join accounts a on a.id = l.account_id
             where l.entry_id = p_entry and not a.active) then
    raise exception 'Entry uses an inactive account';
  end if;

  select value into v_four_eyes from settings where key = 'four_eyes_sources';
  if v_four_eyes ? e.source::text and e.created_by = auth.uid() then
    raise exception 'Four-eyes rule: a % entry must be posted by someone other than its preparer', e.source;
  end if;

  -- number: <ENTITY>-<YEAR>-<000001>
  v_year := extract(year from e.entry_date)::integer;
  insert into je_counters (entity_id, year, last_no) values (e.entity_id, v_year, 1)
  on conflict (entity_id, year) do update set last_no = je_counters.last_no + 1
  returning last_no into v_no;
  select code into v_code from entities where id = e.entity_id;
  v_entry_no := v_code || '-' || v_year || '-' || lpad(v_no::text, 6, '0');

  -- hash chain per entity
  select hash into v_prev from journal_entries
   where entity_id = e.entity_id and hash is not null
   order by posted_at desc, entry_no desc limit 1;
  v_payload := public.journal_entry_payload(p_entry, v_entry_no);
  v_hash := encode(digest(coalesce(v_prev, '') || v_payload, 'sha256'), 'hex');

  perform set_config('loxo.posting', p_entry::text, true);
  update journal_entries
     set status = 'posted', entry_no = v_entry_no, posted_by = auth.uid(),
         posted_at = clock_timestamp(), prev_hash = v_prev, hash = v_hash
   where id = p_entry;

  return v_entry_no;
end;
$$;

-- Canonical text of an entry for hashing: header + lines in line order.
create or replace function public.journal_entry_payload(p_entry uuid, p_entry_no text)
returns text
language sql stable
security definer set search_path = public
as $$
  select concat_ws('|', p_entry_no, e.entity_id, e.entry_date, e.description, e.source,
                   coalesce(e.source_ref, ''), coalesce(e.document_id::text, ''),
                   (select string_agg(concat_ws(';', l.line_no, a.number, l.debit_cents, l.credit_cents,
                                                coalesce(l.currency, ''), coalesce(l.fc_amount_cents::text, ''),
                                                coalesce(l.vat_code, ''), coalesce(l.project_id::text, ''),
                                                l.description),
                                      '/' order by l.line_no, l.id)
                      from journal_lines l join accounts a on a.id = l.account_id
                     where l.entry_id = e.id))
    from journal_entries e where e.id = p_entry;
$$;

-- Re-hash every posted entry of an entity in order; returns the entries whose
-- stored hash no longer matches (empty = ledger untouched).
create or replace function public.verify_ledger_chain(p_entity uuid)
returns table (entry_no text, problem text)
language plpgsql stable
security definer set search_path = public
as $$
declare
  r record;
  v_prev text := null;
  v_hash text;
begin
  if not public.can_read_books() then raise exception 'Not allowed'; end if;
  for r in select * from journal_entries
            where entity_id = p_entity and hash is not null
            order by posted_at, entry_no loop
    if r.prev_hash is distinct from v_prev then
      entry_no := r.entry_no; problem := 'chain broken (previous hash differs)'; return next;
    end if;
    v_hash := encode(digest(coalesce(r.prev_hash, '') || public.journal_entry_payload(r.id, r.entry_no), 'sha256'), 'hex');
    if v_hash <> r.hash then
      entry_no := r.entry_no; problem := 'content changed after posting'; return next;
    end if;
    v_prev := r.hash;
  end loop;
end;
$$;

-- Reverse a posted entry: a mirror entry dated p_date, posted at once.
create or replace function public.reverse_journal_entry(p_entry uuid, p_date date, p_reason text)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  e journal_entries%rowtype;
  v_new uuid;
  v_no text;
begin
  if not public.is_finance() then raise exception 'Finance role required'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  select * into e from journal_entries where id = p_entry for update;
  if not found or e.status <> 'posted' then raise exception 'Only posted entries can be reversed'; end if;

  insert into journal_entries (entity_id, entry_date, description, source, source_ref, document_id,
                               reversal_of, reversal_reason, created_by)
  values (e.entity_id, p_date, 'Reversal of ' || e.entry_no || ': ' || p_reason, 'reversal',
          e.source_ref, e.document_id, e.id, p_reason, auth.uid())
  returning id into v_new;

  insert into journal_lines (entry_id, line_no, account_id, debit_cents, credit_cents, currency,
                             fc_amount_cents, fx_rate, vat_code, cost_center_id, project_id, description)
  select v_new, line_no, account_id, credit_cents, debit_cents, currency,
         case when fc_amount_cents is null then null else -fc_amount_cents end,
         fx_rate, vat_code, cost_center_id, project_id, description
    from journal_lines where entry_id = e.id;

  v_no := public.post_journal_entry(v_new);
  perform set_config('loxo.reversing', e.id::text, true);
  update journal_entries set status = 'reversed', reversed_by = v_new where id = e.id;
  return v_no;
end;
$$;

-- ---------- period close / reopen ----------
create or replace function public.close_period(p_entity uuid, p_period text, p_note text default null)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_finance() then raise exception 'Finance role required'; end if;
  if exists (select 1 from journal_entries where entity_id = p_entity and period = p_period and status = 'draft') then
    raise exception 'Period % still has draft entries; post or delete them first', p_period;
  end if;
  insert into fiscal_periods (entity_id, period, status, closed_by, closed_at, note)
  values (p_entity, p_period, 'closed', auth.uid(), now(), p_note)
  on conflict (entity_id, period)
  do update set status = 'closed', closed_by = auth.uid(), closed_at = now(), note = p_note;
end;
$$;

create or replace function public.reopen_period(p_entity uuid, p_period text, p_reason text)
returns void
language plpgsql
security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Only an admin can reopen a period'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required'; end if;
  update fiscal_periods set status = 'open', note = 'Reopened: ' || p_reason
   where entity_id = p_entity and period = p_period;
end;
$$;

-- ---------- trial balance ----------
-- Balance sheet accounts carry everything before p_from as opening balance;
-- income statement accounts only from 1 January of p_from's year.
create or replace function public.trial_balance(p_entity uuid, p_from date, p_to date)
returns table (
  account_id uuid, number text, name text, class account_class,
  opening_cents bigint, debit_cents bigint, credit_cents bigint, closing_cents bigint
)
language sql stable
security invoker
as $$
  with lines as (
    select l.account_id, e.entry_date, l.debit_cents, l.credit_cents
      from journal_lines l
      join journal_entries e on e.id = l.entry_id
     where e.entity_id = p_entity and e.status in ('posted', 'reversed') and e.entry_date <= p_to
  )
  select a.id, a.number, a.name, a.class,
         coalesce(sum(case when x.entry_date < p_from
                             and (a.class <> 'pl' or x.entry_date >= date_trunc('year', p_from)::date)
                           then x.debit_cents - x.credit_cents end), 0)::bigint,
         coalesce(sum(case when x.entry_date >= p_from then x.debit_cents end), 0)::bigint,
         coalesce(sum(case when x.entry_date >= p_from then x.credit_cents end), 0)::bigint,
         coalesce(sum(case when x.entry_date >= p_from
                             or a.class <> 'pl' or x.entry_date >= date_trunc('year', p_from)::date
                           then x.debit_cents - x.credit_cents end), 0)::bigint
    from accounts a
    left join lines x on x.account_id = a.id
   where a.entity_id = p_entity
   group by a.id, a.number, a.name, a.class
  having count(x.account_id) > 0
   order by a.number;
$$;

-- ---------- audit ----------
create trigger audit_entities after insert or update or delete on entities
  for each row execute function public.audit_trigger();
create trigger audit_accounts after insert or update or delete on accounts
  for each row execute function public.audit_trigger();
create trigger audit_fiscal_periods after insert or update or delete on fiscal_periods
  for each row execute function public.audit_trigger();
create trigger audit_projects after insert or update or delete on projects
  for each row execute function public.audit_trigger();
create trigger audit_documents after insert or update on documents
  for each row execute function public.audit_trigger();
create trigger audit_journal_entries after insert or update or delete on journal_entries
  for each row execute function public.audit_trigger();
create trigger audit_journal_lines after insert or update or delete on journal_lines
  for each row execute function public.audit_trigger();

-- ---------- RLS ----------
alter table entities enable row level security;
alter table accounts enable row level security;
alter table fiscal_periods enable row level security;
alter table projects enable row level security;
alter table documents enable row level security;
alter table fx_rates enable row level security;
alter table journal_entries enable row level security;
alter table journal_lines enable row level security;
alter table je_counters enable row level security;

-- reference data: everyone reads (coding dropdowns), admin writes
create policy "entities: read" on entities for select to authenticated using (true);
create policy "entities: admin write" on entities for all to authenticated
  using (is_admin()) with check (is_admin());
create policy "accounts: read" on accounts for select to authenticated using (true);
create policy "accounts: finance write" on accounts for all to authenticated
  using (is_finance()) with check (is_finance());
create policy "projects: read" on projects for select to authenticated using (true);
create policy "projects: finance write" on projects for all to authenticated
  using (is_finance()) with check (is_finance());
create policy "fx: read" on fx_rates for select to authenticated using (true);
create policy "fx: finance write" on fx_rates for all to authenticated
  using (is_finance()) with check (is_finance());

-- books: finance + auditor read, finance writes (functions enforce the rest)
create policy "periods: read" on fiscal_periods for select to authenticated using (can_read_books());
create policy "documents: read" on documents for select to authenticated using (can_read_books());
create policy "documents: finance insert" on documents for insert to authenticated with check (is_finance());
create policy "documents: finance update" on documents for update to authenticated using (is_finance());
create policy "je: read" on journal_entries for select to authenticated using (can_read_books());
create policy "je: finance insert" on journal_entries for insert to authenticated
  with check (is_finance() and status = 'draft');
create policy "je: finance update" on journal_entries for update to authenticated using (is_finance());
create policy "je: finance delete" on journal_entries for delete to authenticated using (is_finance());
create policy "jl: read" on journal_lines for select to authenticated using (can_read_books());
create policy "jl: finance write" on journal_lines for all to authenticated
  using (is_finance()) with check (is_finance());
-- je_counters: no policies — only the security-definer posting function touches it

-- auditors may read the audit log too
drop policy if exists "audit: finance read" on audit_log;
create policy "audit: books read" on audit_log for select to authenticated using (can_read_books());
