-- =========================================================
-- seed.sql — reference data (idempotent).
-- Users & cards-with-holders are seeded by `npm run seed:users`
-- because auth users must be created through the Auth admin API.
-- =========================================================

-- Expense types with Swiss PME chart of accounts codes
insert into expense_types (name, account_code, vat_default, module) values
  ('IT & software',           '6570', 8.1, 'both'),
  ('Office supplies',         '6500', 8.1, 'both'),
  ('Travel',                  '6640', 8.1, 'both'),
  ('Meals & representation',  '6642', 8.1, 'card'),
  ('Vehicle costs',           '6200', 8.1, 'both'),
  ('Tools & small equipment', '6100', 8.1, 'purchase'),
  ('Machinery / Assets',      '1500', 8.1, 'purchase'),
  ('Marketing',               '6600', 8.1, 'both'),
  ('Training',                '6580', 8.1, 'both'),
  ('Lodging',                 '6640', 3.8, 'card'),
  ('Books & media',           '6580', 2.6, 'both'),
  -- categories from the employee expense note
  ('Flights',                 '6640', 0,   'both'),   -- cross-border air transport is zero-rated
  ('Ground transport',        '6640', 8.1, 'both'),
  ('Private car mileage',     '6200', 0,   'both')
on conflict (name) do nothing;

-- Cost centers
insert into cost_centers (code, name) values
  ('GEN', 'General'),
  ('OPS', 'Ops'),
  ('SAL', 'Sales')
on conflict (code) do nothing;

-- Settings: asset capitalization threshold CHF 1'000; expense-claim approval
-- threshold CHF 200; private-car mileage rate CHF 0.70/km
insert into settings (key, value) values
  ('asset_cap_threshold_cents',              '100000'::jsonb),
  ('reimbursement_approval_threshold_cents', '20000'::jsonb),
  ('mileage_rate_cents_per_km',              '70'::jsonb)
on conflict (key) do nothing;
