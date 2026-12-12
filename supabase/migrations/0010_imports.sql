-- =========================================================
-- 0010_imports.sql — parallel run with AbaNinja, Clockify timesheets
--
--   AbaNinja stays the books of record during the parallel run.
--   Its "Extraits de compte" export is loaded as a shadow ledger
--   so every month the app can compare, account by account,
--   its own trial balance with AbaNinja's.
--
--   Clockify exports (Excel) feed the monthly capitalisation of
--   own software development (Dr 1740 / Cr 3611) and the project
--   cost allocation used for grant reporting.
-- =========================================================

-- ---------- AbaNinja shadow ledger ----------
create table aba_imports (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  filename text not null,
  sha256 text not null,
  date_from date,
  date_to date,
  account_count integer not null default 0,
  line_count integer not null default 0,
  imported_by uuid references profiles (id) default auth.uid(),
  imported_at timestamptz not null default now(),
  unique (entity_id, sha256)
);

-- one row per account in the export: its carried-forward balance
create table aba_accounts (
  import_id uuid not null references aba_imports (id) on delete cascade,
  number text not null,
  name text not null,
  opening_cents bigint not null default 0,      -- "Report de solde"
  closing_cents bigint not null default 0,      -- last running balance in the export
  currency char(3),
  primary key (import_id, number)
);

create table aba_lines (
  id bigint generated always as identity primary key,
  import_id uuid not null references aba_imports (id) on delete cascade,
  account_number text not null,
  line_date date not null,
  text text not null default '',
  counter_account text,
  reference text,
  doc_no text,
  debit_cents bigint not null default 0,
  credit_cents bigint not null default 0,
  balance_cents bigint,
  currency char(3),
  vat_code text,
  fx_rate numeric(18, 8),
  fc_currency char(3),
  fc_debit_cents bigint,
  fc_credit_cents bigint,
  partner text,
  author text,
  entered_on date,
  booking_state text
);

create index aba_lines_import_account_idx on aba_lines (import_id, account_number, line_date);

-- AbaNinja balance of every account at a date (debit positive)
create or replace function public.aba_balances(p_import uuid, p_as_of date)
returns table (number text, name text, balance_cents bigint)
language sql stable
security invoker
as $$
  select a.number, a.name,
         (a.opening_cents + coalesce(sum(l.debit_cents - l.credit_cents), 0))::bigint
    from aba_accounts a
    left join aba_lines l
      on l.import_id = a.import_id and l.account_number = a.number and l.line_date <= p_as_of
   where a.import_id = p_import
   group by a.number, a.name, a.opening_cents
   order by a.number;
$$;

-- ---------- Clockify ----------
create table timesheet_imports (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  filename text not null,
  sha256 text not null,
  date_from date,
  date_to date,
  row_count integer not null default 0,
  total_hours numeric(12, 2) not null default 0,
  imported_by uuid references profiles (id) default auth.uid(),
  imported_at timestamptz not null default now(),
  capitalisation_entry_id uuid references journal_entries (id),
  unique (entity_id, sha256)
);

create table time_entries (
  id bigint generated always as identity primary key,
  import_id uuid not null references timesheet_imports (id) on delete cascade,
  project text not null default '',
  client text,
  task text,
  description text,
  user_name text not null default '',
  user_email text,
  user_group text,
  tags text,
  work_date date not null,
  hours numeric(10, 2) not null,
  billable boolean,
  approval_status text
);

create index time_entries_import_idx on time_entries (import_id);
create index time_entries_user_idx on time_entries (user_email, work_date);

-- Clockify project name -> how its hours are treated.
-- Seeded from the mapping table in the Clockify workbook; editable in the app.
create table timesheet_project_map (
  entity_id uuid not null references entities (id),
  clockify_project text not null,
  allocation work_allocation not null,
  project_id uuid references projects (id),
  updated_at timestamptz not null default now(),
  primary key (entity_id, clockify_project)
);

-- Hourly cost per person (gross salary / contractual hours). Sensitive: finance only.
create table employee_cost_rates (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  user_email text not null,
  display_name text not null default '',
  valid_from date not null,
  hourly_cost_cents integer not null check (hourly_cost_cents > 0),
  note text,
  unique (entity_id, user_email, valid_from)
);

-- ---------- audit ----------
create trigger audit_aba_imports after insert or update or delete on aba_imports
  for each row execute function public.audit_trigger();
create trigger audit_timesheet_imports after insert or update or delete on timesheet_imports
  for each row execute function public.audit_trigger();
create trigger audit_timesheet_project_map after insert or update or delete on timesheet_project_map
  for each row execute function public.audit_trigger();
create trigger audit_employee_cost_rates after insert or update or delete on employee_cost_rates
  for each row execute function public.audit_trigger();

-- ---------- RLS: finance writes, finance + auditor read ----------
alter table aba_imports enable row level security;
alter table aba_accounts enable row level security;
alter table aba_lines enable row level security;
alter table timesheet_imports enable row level security;
alter table time_entries enable row level security;
alter table timesheet_project_map enable row level security;
alter table employee_cost_rates enable row level security;

create policy "aba_imports: read" on aba_imports for select to authenticated using (can_read_books());
create policy "aba_imports: write" on aba_imports for all to authenticated using (is_finance()) with check (is_finance());
create policy "aba_accounts: read" on aba_accounts for select to authenticated using (can_read_books());
create policy "aba_accounts: write" on aba_accounts for all to authenticated using (is_finance()) with check (is_finance());
create policy "aba_lines: read" on aba_lines for select to authenticated using (can_read_books());
create policy "aba_lines: write" on aba_lines for all to authenticated using (is_finance()) with check (is_finance());
create policy "ts_imports: read" on timesheet_imports for select to authenticated using (can_read_books());
create policy "ts_imports: write" on timesheet_imports for all to authenticated using (is_finance()) with check (is_finance());
create policy "time_entries: read" on time_entries for select to authenticated using (can_read_books());
create policy "time_entries: write" on time_entries for all to authenticated using (is_finance()) with check (is_finance());
create policy "ts_map: read" on timesheet_project_map for select to authenticated using (can_read_books());
create policy "ts_map: write" on timesheet_project_map for all to authenticated using (is_finance()) with check (is_finance());
-- salary-derived rates: finance only, not the auditor by default
create policy "rates: finance" on employee_cost_rates for all to authenticated using (is_finance()) with check (is_finance());

-- class of several account numbers at once (used when the chart is created from an import)
create or replace function public.swiss_account_classes(p_numbers text[])
returns table (number text, class account_class)
language sql immutable
as $$ select n, public.swiss_account_class(n) from unnest(p_numbers) as n $$;

-- hours per Clockify project in one import (for the mapping table)
create or replace function public.timesheet_hours_by_project(p_import uuid)
returns table (project text, client text, hours numeric)
language sql stable
security invoker
as $$
  select project, min(client), sum(hours)
    from time_entries where import_id = p_import
   group by project order by sum(hours) desc;
$$;
