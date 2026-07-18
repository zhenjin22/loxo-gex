-- =========================================================
-- 0004_vendors.sql — self-learning vendor directory
-- Auto-populated from purchases; provides autocomplete +
-- payment/default prefill in the New Purchase form.
-- =========================================================

create table vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  payment_iban text,
  payment_qr_reference text,
  default_expense_type_id uuid references expense_types (id),
  default_cost_center_id uuid references cost_centers (id),
  vat_default numeric(4, 2),
  currency char(3) not null default 'CHF',
  active boolean not null default true,
  last_used_at timestamptz not null default now()
);

-- one vendor per name, case-insensitive ("Digitec" == "digitec")
create unique index vendors_name_lower_idx on vendors (lower(name));
create index vendors_last_used_idx on vendors (last_used_at desc);

alter table vendors enable row level security;

-- read/learn by everyone (the directory is shared knowledge);
-- deleting is admin-only, deactivation covers the rest
create policy "vendors: read" on vendors
  for select to authenticated using (true);
create policy "vendors: learn insert" on vendors
  for insert to authenticated with check (true);
create policy "vendors: learn update" on vendors
  for update to authenticated using (true);
create policy "vendors: admin delete" on vendors
  for delete to authenticated using (is_admin());

create trigger audit_vendors after insert or update or delete on vendors
  for each row execute function public.audit_trigger();
