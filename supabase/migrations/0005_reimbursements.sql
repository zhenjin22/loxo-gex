-- =========================================================
-- 0005_reimbursements.sql — employee expense reimbursement
--   Replaces the signed Excel "Expenses Note".
--   One claim = one bank transfer = one payment reference.
--   Threshold approval is the single, deliberate exception
--   to the app's "no approval workflows" rule.
-- =========================================================

-- ---------- enums ----------
create type claim_status as enum ('draft', 'submitted', 'approved', 'paid', 'closed');
create type claim_line_kind as enum ('expense', 'mileage');

-- ---------- payout account, maintained by the employee on /account ----------
-- No RLS change needed: "profiles: update own name" (0002_rls.sql:22) pins only
-- role and active in its WITH CHECK, so an owner may write this column.
alter table profiles add column payment_iban text;

-- ---------- readable, race-free claim numbers: EXP-202607-0007 ----------
create sequence expense_claim_no_seq;

-- ---------- claims (the "Expenses Note" header) ----------
create table expense_claims (
  id uuid primary key default gen_random_uuid(),
  claim_number text not null unique default (
    'EXP-' || to_char(now(), 'YYYYMM') || '-' ||
    lpad(nextval('expense_claim_no_seq')::text, 4, '0')
  ),
  claimant_id uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  title text not null default '',
  note_date date not null default current_date,       -- "Date & Place"; drives the accounting period
  cost_center_id uuid references cost_centers (id),   -- "Chargeable project" (header default for lines)
  status claim_status not null default 'draft',
  submitted_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references profiles (id),
  paid_at timestamptz,
  paid_by uuid references profiles (id),
  payment_iban text,                                  -- snapshot of the IBAN actually paid
  finance_note text,                                  -- send-back reason
  accounting_period text,                             -- 'YYYY-MM', set at month lock
  locked boolean not null default false,
  constraint expense_claims_no_self_approval
    check (approved_by is null or approved_by <> claimant_id)
);

create index expense_claims_claimant_idx  on expense_claims (claimant_id);
create index expense_claims_status_idx    on expense_claims (status);
create index expense_claims_note_date_idx on expense_claims (note_date);
create index expense_claims_period_idx    on expense_claims (accounting_period);

-- ---------- claim lines (one row of the Excel note) ----------
create table expense_claim_lines (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references expense_claims (id) on delete cascade,
  line_kind claim_line_kind not null default 'expense',
  expense_date date not null default current_date,
  description text not null default '',             -- "Purpose (with the name of supplier)"
  expense_type_id uuid references expense_types (id),
  cost_center_id uuid references cost_centers (id), -- overrides the claim header
  currency char(3) not null default 'CHF' check (currency ~ '^[A-Z]{3}$'),
  amount_cents integer not null default 0,          -- "Total Nominal", original currency
  fx_rate numeric(12, 6) not null default 1,        -- "Exchange Rate (if necessary)"
  amount_chf_cents integer not null default 0,      -- "Total CHF" — the only figure ever paid
  vat_rate numeric(4, 2) not null default 0,        -- "TVA"; foreign lines stay 0, see README
  amount_vat_cents integer not null default 0,      -- VAT included in amount_chf_cents
  distance_km numeric(8, 1),                        -- "Private Car Distance (km)"
  mileage_rate_cents_per_km integer,                -- snapshot of the rate actually applied
  receipt_file_path text,                           -- bucket 'receipts'
  no_receipt_reason text,
  created_at timestamptz not null default now(),

  constraint eclines_fx_positive check (fx_rate > 0),
  constraint eclines_chf_identity check (
    currency <> 'CHF' or (fx_rate = 1 and amount_chf_cents = amount_cents)
  ),
  constraint eclines_mileage check (
    line_kind <> 'mileage' or (
      distance_km is not null and distance_km > 0
      and mileage_rate_cents_per_km is not null
      and currency = 'CHF' and vat_rate = 0 and amount_vat_cents = 0
      and receipt_file_path is null
    )
  )
);
-- NOTE: deliberately NO "receipt or reason" constraint — a draft line must be
-- savable half-filled (photograph the receipt later). Enforced in submitClaim().

create index expense_claim_lines_claim_idx on expense_claim_lines (claim_id);
create index expense_claim_lines_date_idx  on expense_claim_lines (expense_date);

-- ---------- audit ----------
create trigger audit_expense_claims after insert or update or delete on expense_claims
  for each row execute function public.audit_trigger();
create trigger audit_expense_claim_lines after insert or update or delete on expense_claim_lines
  for each row execute function public.audit_trigger();

-- ---------- lock enforcement ----------
create trigger lock_expense_claims before update or delete on expense_claims
  for each row execute function public.enforce_lock();

-- Lines inherit the parent's lock — no second `locked` column to drift.
-- Fires on INSERT too: enforce_lock() only covers update/delete, which would
-- leave a hole where a new line could be appended to a locked claim.
create or replace function public.enforce_claim_line_lock()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_locked boolean;
begin
  select locked into v_locked
    from expense_claims
   where id = coalesce(new.claim_id, old.claim_id);
  -- v_locked is null while the parent is being cascade-deleted: allow.
  if coalesce(v_locked, false) and not public.is_finance() then
    raise exception 'This expense line belongs to a locked accounting period';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger lock_expense_claim_lines
  before insert or update or delete on expense_claim_lines
  for each row execute function public.enforce_claim_line_lock();

-- ---------- field guard: RLS WITH CHECK cannot pin individual columns ----------
create or replace function public.enforce_claim_fields()
returns trigger
language plpgsql
as $$
begin
  if public.is_finance() then
    return new;
  end if;
  if new.claim_number      is distinct from old.claim_number
  or new.claimant_id       is distinct from old.claimant_id
  or new.approved_at       is distinct from old.approved_at
  or new.approved_by       is distinct from old.approved_by
  or new.paid_at           is distinct from old.paid_at
  or new.paid_by           is distinct from old.paid_by
  or new.payment_iban      is distinct from old.payment_iban
  or new.accounting_period is distinct from old.accounting_period
  or new.locked            is distinct from old.locked
  or new.status not in ('draft', 'submitted') then
    raise exception 'Only finance may change approval, payment or accounting-period fields';
  end if;
  return new;
end;
$$;

create trigger claim_fields_expense_claims before update on expense_claims
  for each row execute function public.enforce_claim_fields();

-- ---------- RLS ----------
alter table expense_claims enable row level security;
alter table expense_claim_lines enable row level security;

create policy "expense_claims: read own or finance" on expense_claims
  for select to authenticated
  using (claimant_id = auth.uid() or is_finance());

-- every claim starts as a draft, for everyone
create policy "expense_claims: create own" on expense_claims
  for insert to authenticated
  with check (status = 'draft' and (claimant_id = auth.uid() or is_finance()));

-- USING sees the OLD row, WITH CHECK the NEW one:
--   draft -> draft      ok       draft -> submitted  ok
--   draft -> approved   blocked  submitted -> *      blocked (employee)
create policy "expense_claims: update own draft or finance" on expense_claims
  for update to authenticated
  using ((claimant_id = auth.uid() and status = 'draft') or is_finance())
  with check ((claimant_id = auth.uid() and status in ('draft', 'submitted')) or is_finance());

create policy "expense_claims: delete own draft or finance" on expense_claims
  for delete to authenticated
  using ((claimant_id = auth.uid() and status = 'draft') or is_finance());

-- Lines inherit from the parent claim. No recursion: expense_claims' policies
-- never reference expense_claim_lines.
create policy "expense_claim_lines: read own or finance" on expense_claim_lines
  for select to authenticated
  using (exists (
    select 1 from expense_claims c
    where c.id = claim_id and (c.claimant_id = auth.uid() or is_finance())
  ));

create policy "expense_claim_lines: insert own draft" on expense_claim_lines
  for insert to authenticated
  with check (exists (
    select 1 from expense_claims c
    where c.id = claim_id
      and ((c.claimant_id = auth.uid() and c.status = 'draft') or is_finance())
  ));

create policy "expense_claim_lines: update own draft" on expense_claim_lines
  for update to authenticated
  using (exists (
    select 1 from expense_claims c
    where c.id = claim_id
      and ((c.claimant_id = auth.uid() and c.status = 'draft') or is_finance())
  ))
  with check (exists (
    select 1 from expense_claims c
    where c.id = claim_id
      and ((c.claimant_id = auth.uid() and c.status = 'draft') or is_finance())
  ));

create policy "expense_claim_lines: delete own draft" on expense_claim_lines
  for delete to authenticated
  using (exists (
    select 1 from expense_claims c
    where c.id = claim_id
      and ((c.claimant_id = auth.uid() and c.status = 'draft') or is_finance())
  ));

-- ---------- settings + reference data (idempotent; mirrored in seed.sql) ----------
insert into settings (key, value) values
  ('reimbursement_approval_threshold_cents', '20000'::jsonb),
  ('mileage_rate_cents_per_km',              '70'::jsonb)
on conflict (key) do nothing;

-- Categories from the Excel note that have no expense type yet.
-- module = 'both' so they appear in the reimbursement picker, which reuses the
-- card taxonomy (.in("module", ['card','both'])) — no enum change needed.
insert into expense_types (name, account_code, vat_default, module) values
  ('Flights',             '6640', 0,   'both'),   -- cross-border air transport is zero-rated
  ('Ground transport',    '6640', 8.1, 'both'),
  ('Private car mileage', '6200', 0,   'both')
on conflict (name) do nothing;
