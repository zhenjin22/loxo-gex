-- =========================================================
-- 0011_card_statements.sql — card statements read from the issuer's PDF
--
-- The BEKB / Viseca statement is one PDF per month for the whole card
-- account (all cardholders). Finance drops the PDF; the app reads it,
-- checks every card total and the statement total against the lines it
-- read, and only then creates one `statements` row per card. Nobody types
-- or maps columns.
--
-- Accounting (LOXO practice in AbaNinja, kept):
--   LSV debit of the statement      Dr 5889 card clearing / Cr 1020 bank   (bank reconciliation)
--   this statement's charges        Dr expense, Dr 1171 input VAT, Dr 6940 fees / Cr 5889
-- Input VAT is claimed only on a line that has a matched receipt showing Swiss VAT.
-- =========================================================

-- ---------- the statement document ----------
create table card_statement_imports (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  statement_date date not null,
  period text not null check (period ~ '^\d{4}-\d{2}$'),   -- month of the statement date
  card_account text,                                       -- e.g. 1107 5670 7063 2789
  source_filename text not null,
  file_path text not null,                                 -- bucket 'statements'
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint,
  document_id uuid references documents (id),

  previous_balance_cents bigint,
  payments_cents bigint,
  total_cents bigint,                                      -- new charges on this statement
  extracted jsonb,                                         -- what the model read, verbatim
  extraction_model text,
  attempts integer not null default 0,
  checks jsonb,                                            -- [{label, expected_cents, read_cents, ok}]
  status text not null default 'uploaded'
    check (status in ('uploaded', 'read', 'mismatch', 'imported', 'failed')),
  error text,

  journal_entry_id uuid references journal_entries (id) on delete set null,
  uploaded_by uuid not null references profiles (id) default auth.uid(),
  uploaded_at timestamptz not null default now(),
  imported_at timestamptz
);

-- the same PDF twice is the same statement
create unique index card_statement_imports_sha_idx on card_statement_imports (sha256);
create index card_statement_imports_period_idx on card_statement_imports (period);

alter table statements
  add column import_id uuid references card_statement_imports (id),
  add column statement_date date,
  add column total_cents bigint;

alter table statement_lines
  add column value_date date,
  add column merchant_category text,     -- issuer's category, e.g. 'Logiciels informatiques'
  add column country char(2),
  add column orig_currency char(3),
  add column orig_amount_cents integer,
  add column fx_rate numeric(18, 10),
  add column fee_cents integer not null default 0,   -- 1% processing fee, included in amount_cents
  add column account_number text,       -- GL account the charge is booked to
  add column account_source text;       -- 'merchant rule' / 'category' / 'expense type' / 'finance'

-- ---------- booking rules (the part the system learns) ----------
-- A merchant rule is written every time finance changes the account on a
-- line, so the same merchant is booked the same way next month.
create table card_account_rules (
  id uuid primary key default gen_random_uuid(),
  entity_id uuid not null references entities (id),
  kind text not null check (kind in ('merchant', 'category')),
  pattern text not null,                 -- lower-case; merchant key or category substring
  account_number text not null check (account_number ~ '^[0-9]{3,6}$'),
  note text,
  learned boolean not null default false,
  hits integer not null default 0,
  updated_by uuid references profiles (id) default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (entity_id, kind, pattern)
);

alter table card_statement_imports enable row level security;
alter table card_account_rules enable row level security;

create policy "card imports: read" on card_statement_imports for select to authenticated
  using (can_read_books());
create policy "card imports: finance write" on card_statement_imports for all to authenticated
  using (is_finance()) with check (is_finance());
create policy "card rules: read" on card_account_rules for select to authenticated
  using (can_read_books());
create policy "card rules: finance write" on card_account_rules for all to authenticated
  using (is_finance()) with check (is_finance());

-- Statement PDFs are vouchers: finance uploads, books readers read, nobody deletes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('statements', 'statements', false, 52428800, array['application/pdf'])
on conflict (id) do nothing;

create policy "statements bucket: finance upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'statements' and public.is_finance());
create policy "statements bucket: books read" on storage.objects for select to authenticated
  using (bucket_id = 'statements' and public.can_read_books());

-- ---------- seed: issuer category -> account (SA chart) ----------
-- Order of precedence at import: merchant rule, then the first category
-- rule whose pattern is contained in the issuer's category, then 6790.
create or replace function public.seed_card_account_rules(p_entity_code text)
returns void
language sql
as $$
insert into card_account_rules (entity_id, kind, pattern, account_number, note, updated_by)
select e.id, r.kind, r.pattern, r.account, r.note, null
from entities e
cross join (values
  ('category', 'logiciel',            '6580', 'software'),
  ('category', 'informati',           '6580', 'IT services, hosting, domains'),
  ('category', 'programmation',       '6580', 'IT services'),
  ('category', 'ordinateur',          '6580', 'computers and software'),
  ('category', 'biens num',           '6580', 'digital goods'),
  ('category', 'comptabilit',         '6580', 'accounting software / services'),
  ('category', 'agences de voyage',   '6640', 'travel'),
  ('category', 'hotel',               '6640', 'travel'),
  ('category', 'hébergement',         '6640', 'travel'),
  ('category', 'hebergement',         '6640', 'travel'),
  ('category', 'aérienne',            '6640', 'travel'),
  ('category', 'aerienne',            '6640', 'travel'),
  ('category', 'transport',           '6640', 'travel'),
  ('category', 'taxi',                '6640', 'travel'),
  ('category', 'parking',             '6640', 'travel'),
  ('category', 'restaurant',          '6640', 'meals while travelling'),
  ('category', 'traiteur',            '6640', 'meals while travelling'),
  ('category', 'boulanger',           '6640', 'meals while travelling'),
  ('category', 'supermarch',          '6500', 'office supplies / kitchen'),
  ('category', 'alimentation',        '6500', 'office supplies / kitchen'),
  ('category', 'grossiste',           '6500', 'office supplies'),
  ('category', 'grandes surfaces',    '6500', 'office supplies'),
  ('category', 'papeterie',           '6500', 'office supplies'),
  ('category', 'télécommunication',   '6510', 'telephone'),
  ('category', 'telecommunication',   '6510', 'telephone'),
  ('category', 'services commerciaux','6680', 'marketing tools'),
  ('category', 'impression',          '6680', 'print and publications'),
  ('category', 'publication',         '6680', 'print and publications'),
  ('category', 'pneu',                '6200', 'vehicle repairs'),
  ('category', 'laverie',             '6200', 'vehicle'),
  ('merchant', 'move mobility',       '6210', 'EV charging'),
  ('merchant', 'tesla',               '6210', 'EV charging / vehicle'),
  ('merchant', 'buffer',              '6680', 'as booked in AbaNinja'),
  ('merchant', 'nzz',                 '6680', 'as booked in AbaNinja'),
  ('merchant', 'salt',                '6510', 'as booked in AbaNinja'),
  ('merchant', 'ups',                 '6513', 'as booked in AbaNinja'),
  ('merchant', 'post',                '6513', 'as booked in AbaNinja'),
  ('merchant', 'regus',               '6790', 'as booked in AbaNinja')
) as r (kind, pattern, account, note)
where e.code = p_entity_code
on conflict (entity_id, kind, pattern) do nothing;
$$;

select public.seed_card_account_rules('SA');

insert into settings (key, value) values
  ('card_accounts', '{"clearing": "5889", "input_vat": "1171", "fees": "6940", "default": "6790"}'::jsonb)
on conflict (key) do nothing;
