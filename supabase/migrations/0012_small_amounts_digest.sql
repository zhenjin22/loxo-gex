-- =========================================================
-- 0012_small_amounts_digest.sql
--
-- Small-amount rule (CFO decision, December 2026): a card charge under
-- CHF 20 needs no receipt. The issuer's statement line is the evidence and
-- no input VAT is claimed on it. Such lines are declared by the system at
-- import (auto_declared), and a receipt that turns up later still attaches
-- to them automatically.
--
-- Weekly digest: the list of missing receipts is published as an RSS feed
-- behind a secret token, so a standard Power Automate flow can mail it
-- from invoice@loxo.ch without premium connectors or IT changes.
-- =========================================================

alter table statement_lines
  add column auto_declared boolean not null default false;

insert into settings (key, value) values
  ('card_small_amount', '{"limit_cents": 2000, "note": "Under CHF 20: card statement is the evidence, no receipt required, no input VAT claimed (CFO policy, Dec 2026)"}'::jsonb)
on conflict (key) do nothing;

-- Server-only secrets: RLS on and no policy, so only the service role reads them.
create table app_secrets (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table app_secrets enable row level security;
revoke all on app_secrets from anon, authenticated;

insert into app_secrets (key, value)
values ('digest_token', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;
