-- =========================================================
-- 0001_schema.sql — enums, tables, triggers (audit + locks)
-- =========================================================

create extension if not exists "pgcrypto";

-- ---------- enums ----------
create type user_role as enum ('employee', 'finance', 'admin');
create type expense_module as enum ('purchase', 'card', 'both');
create type purchase_category as enum ('tool', 'asset', 'general');
create type purchase_status as enum ('open', 'paid', 'closed');
create type statement_status as enum ('open', 'closed');
create type line_status as enum ('unmatched', 'matched', 'no_receipt');

-- ---------- profiles ----------
create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  role user_role not null default 'employee',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- auto-create a profile for each new auth user
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- reference tables ----------
create table cost_centers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  active boolean not null default true
);

create table expense_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  account_code text not null,           -- Swiss PME chart of accounts, used in AbaNinja export
  vat_default numeric(4, 2) not null default 8.1,
  module expense_module not null default 'both',
  active boolean not null default true
);

create table cards (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  last4 text not null check (last4 ~ '^[0-9]{4}$'),
  holder_id uuid references profiles (id),
  active boolean not null default true
);

create table settings (
  key text primary key,
  value jsonb not null
);

-- ---------- purchases ----------
create table purchases (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  vendor_name text not null,
  invoice_number text,
  invoice_date date not null,
  due_date date,
  currency char(3) not null default 'CHF' check (currency in ('CHF', 'EUR')),
  amount_gross_cents integer not null check (amount_gross_cents >= 0),
  vat_rate numeric(4, 2) not null default 8.1,   -- 8.1 / 2.6 / 3.8 / 0
  amount_net_cents integer not null default 0,
  amount_vat_cents integer not null default 0,
  category purchase_category not null default 'general',
  asset_description text,
  asset_useful_life_years integer,
  expense_type_id uuid references expense_types (id),
  cost_center_id uuid references cost_centers (id),
  payment_iban text,
  payment_qr_reference text,
  invoice_file_path text,
  status purchase_status not null default 'open',
  paid_at timestamptz,
  paid_by uuid references profiles (id),
  accounting_period text,                        -- 'YYYY-MM', set at month lock
  locked boolean not null default false
);

create index purchases_created_by_idx on purchases (created_by);
create index purchases_status_due_idx on purchases (status, due_date);
create index purchases_invoice_date_idx on purchases (invoice_date);

-- ---------- statements & lines ----------
create table statements (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references cards (id),
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  imported_by uuid not null references profiles (id),
  imported_at timestamptz not null default now(),
  source_filename text,
  column_mapping jsonb,
  status statement_status not null default 'open',
  unique (card_id, period)
);

create table statement_lines (
  id uuid primary key default gen_random_uuid(),
  statement_id uuid not null references statements (id) on delete cascade,
  txn_date date not null,
  description text not null default '',
  amount_cents integer not null,
  currency char(3) not null default 'CHF',
  raw jsonb,
  spender_id uuid references profiles (id),
  status line_status not null default 'unmatched',
  receipt_file_path text,
  expense_type_id uuid references expense_types (id),
  cost_center_id uuid references cost_centers (id),
  vat_rate numeric(4, 2),
  justification text,
  matched_at timestamptz,
  matched_by uuid references profiles (id),
  locked boolean not null default false
);

create index statement_lines_statement_idx on statement_lines (statement_id);
create index statement_lines_spender_idx on statement_lines (spender_id);
create index statement_lines_status_idx on statement_lines (status);

-- ---------- audit log ----------
create table audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references profiles (id) on delete set null,
  action text not null,
  entity text not null,
  entity_id text,
  diff jsonb,
  at timestamptz not null default now()
);

create index audit_log_entity_idx on audit_log (entity, entity_id);
create index audit_log_at_idx on audit_log (at desc);

-- ---------- role helpers ----------
create or replace function public.is_finance()
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role in ('finance', 'admin') and active
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql stable
security definer set search_path = public
as $$
  select exists (
    select 1 from profiles
    where id = auth.uid() and role = 'admin' and active
  );
$$;

-- ---------- audit trigger: every mutation logged ----------
create or replace function public.audit_trigger()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_old jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_new jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_id text := coalesce((v_new ->> 'id'), (v_old ->> 'id'), (v_new ->> 'key'), (v_old ->> 'key'));
begin
  -- drop noisy blobs from the diff
  v_old := v_old - 'raw';
  v_new := v_new - 'raw';
  insert into audit_log (actor_id, action, entity, entity_id, diff)
  values (auth.uid(), tg_op, tg_table_name, v_id, jsonb_build_object('old', v_old, 'new', v_new));
  return coalesce(new, old);
end;
$$;

create trigger audit_purchases after insert or update or delete on purchases
  for each row execute function public.audit_trigger();
create trigger audit_statements after insert or update or delete on statements
  for each row execute function public.audit_trigger();
create trigger audit_statement_lines after insert or update or delete on statement_lines
  for each row execute function public.audit_trigger();
create trigger audit_cards after insert or update or delete on cards
  for each row execute function public.audit_trigger();
create trigger audit_expense_types after insert or update or delete on expense_types
  for each row execute function public.audit_trigger();
create trigger audit_cost_centers after insert or update or delete on cost_centers
  for each row execute function public.audit_trigger();
create trigger audit_settings after insert or update or delete on settings
  for each row execute function public.audit_trigger();
create trigger audit_profiles after update on profiles
  for each row execute function public.audit_trigger();

-- ---------- lock enforcement ----------
-- Locked rows are immutable for everyone except finance/admin (their unlock/
-- edit actions are still audit-logged by the triggers above).
create or replace function public.enforce_lock()
returns trigger
language plpgsql
as $$
begin
  if old.locked and not public.is_finance() then
    raise exception 'This row belongs to a locked accounting period';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger lock_purchases before update or delete on purchases
  for each row execute function public.enforce_lock();
create trigger lock_statement_lines before update or delete on statement_lines
  for each row execute function public.enforce_lock();
