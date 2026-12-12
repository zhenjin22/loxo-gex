-- =========================================================
-- seed_loxo.sql — LOXO entities (idempotent). Run after seed.sql.
--   The chart of accounts is not seeded here: it is created from
--   the first AbaNinja import (Ledger → AbaNinja import), so the
--   app uses exactly AbaNinja's account numbers and names.
-- =========================================================

insert into entities (code, name, country, base_currency, vat_number, books_of_record)
values ('SA', 'LOXO SA', 'CH', 'CHF', 'CHE-430.224.799 MWST', 'abaninja')
on conflict (code) do nothing;

insert into entities (code, name, country, base_currency, books_of_record, parent_id, ownership_pct)
select 'GMBH', 'LOXO GmbH', 'DE', 'EUR', 'datev', id, 100
  from entities where code = 'SA'
on conflict (code) do nothing;

-- Clockify project treatment, from "202609 Clockify - accounting tagged.xlsx"
insert into timesheet_project_map (entity_id, clockify_project, allocation)
select e.id, m.project, m.allocation::work_allocation
  from entities e,
  (values
    ('1 - Software generic activities', 'internal_development'),
    ('2 - Mechanical generic activities', 'internal_development'),
    ('3 - Hardware generic activities', 'internal_development'),
    ('4 - Admin', 'internal_development'),
    ('5 - Business development', 'internal_development'),
    ('6 - Alpha', 'internal_development'),
    ('7 - Delta', 'internal_development'),
    ('8 - MarkCom', 'internal_development'),
    ('DXC', 'internal_development'),
    ('LOXOTIC', 'internal_development'),
    ('SIP-grant', 'internal_development'),
    ('SPU project with new HW', 'internal_development'),
    ('CCAM-ERAS', 'external_project'),
    ('Chorus', 'external_project'),
    ('MB4 System resilience needs with automated vehicles', 'external_project'),
    ('MUDAV', 'external_project'),
    ('OPEVA', 'external_project'),
    ('REWEnomous', 'external_project'),
    ('Robustify', 'external_project'),
    ('S2.0 Autonomous', 'external_project')
  ) as m(project, allocation)
 where e.code = 'SA'
on conflict do nothing;

insert into settings (key, value) values
  ('capitalisation_accounts', '{"asset": "1740", "income": "3611"}'::jsonb)
on conflict (key) do nothing;

-- card booking rules by issuer category (see 0011_card_statements.sql)
select public.seed_card_account_rules('SA');
