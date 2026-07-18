-- =========================================================
-- 0002_rls.sql — Row Level Security
--   employees: own purchases; card lines they spent, plus
--   unclaimed lines (claimable by anyone); reference data readable.
--   finance/admin: everything.
-- =========================================================

alter table profiles enable row level security;
alter table cost_centers enable row level security;
alter table expense_types enable row level security;
alter table cards enable row level security;
alter table settings enable row level security;
alter table purchases enable row level security;
alter table statements enable row level security;
alter table statement_lines enable row level security;
alter table audit_log enable row level security;

-- ---------- profiles ----------
-- Everyone needs names for dropdowns / "who spent this".
create policy "profiles: read all" on profiles
  for select to authenticated using (true);
create policy "profiles: update own name" on profiles
  for update to authenticated
  using (id = auth.uid() or is_admin())
  with check (
    is_admin()
    or (id = auth.uid()
        and role = (select p.role from profiles p where p.id = auth.uid())
        and active = (select p.active from profiles p where p.id = auth.uid()))
  );
create policy "profiles: admin insert" on profiles
  for insert to authenticated with check (is_admin());

-- ---------- reference data ----------
create policy "cost_centers: read" on cost_centers for select to authenticated using (true);
create policy "cost_centers: admin write" on cost_centers for all to authenticated
  using (is_admin()) with check (is_admin());

create policy "expense_types: read" on expense_types for select to authenticated using (true);
create policy "expense_types: admin write" on expense_types for all to authenticated
  using (is_admin()) with check (is_admin());

create policy "cards: read" on cards for select to authenticated using (true);
create policy "cards: admin write" on cards for all to authenticated
  using (is_admin()) with check (is_admin());

create policy "settings: read" on settings for select to authenticated using (true);
create policy "settings: admin write" on settings for all to authenticated
  using (is_admin()) with check (is_admin());

-- ---------- purchases ----------
create policy "purchases: read own or finance" on purchases
  for select to authenticated
  using (created_by = auth.uid() or is_finance());

create policy "purchases: create own" on purchases
  for insert to authenticated
  with check (created_by = auth.uid() or is_finance());

-- lock enforcement itself is done by the enforce_lock trigger
create policy "purchases: update own or finance" on purchases
  for update to authenticated
  using (created_by = auth.uid() or is_finance());

create policy "purchases: delete finance" on purchases
  for delete to authenticated using (is_finance());

-- ---------- statements ----------
-- lines are visible to spenders, so statement headers are readable by all
create policy "statements: read" on statements
  for select to authenticated using (true);
create policy "statements: finance write" on statements
  for all to authenticated using (is_finance()) with check (is_finance());

-- ---------- statement lines ----------
-- Visible: my lines, unclaimed lines (anyone can claim "this was me"),
-- lines on cards I hold, everything for finance.
create policy "lines: read" on statement_lines
  for select to authenticated
  using (
    spender_id = auth.uid()
    or spender_id is null
    or exists (select 1 from cards c where c.id = (select s.card_id from statements s where s.id = statement_id) and c.holder_id = auth.uid())
    or is_finance()
  );

create policy "lines: finance insert" on statement_lines
  for insert to authenticated with check (is_finance());

-- Employees may update lines they spent, claim unclaimed lines, or manage
-- lines on a card they hold. Finance may update anything.
create policy "lines: update" on statement_lines
  for update to authenticated
  using (
    spender_id = auth.uid()
    or spender_id is null
    or exists (select 1 from cards c join statements s on s.card_id = c.id
               where s.id = statement_id and c.holder_id = auth.uid())
    or is_finance()
  )
  with check (
    spender_id = auth.uid()
    or exists (select 1 from cards c join statements s on s.card_id = c.id
               where s.id = statement_id and c.holder_id = auth.uid())
    or is_finance()
  );

create policy "lines: finance delete" on statement_lines
  for delete to authenticated using (is_finance());

-- ---------- audit log ----------
-- Written by security-definer trigger only; viewer is admin (finance may read too).
create policy "audit: finance read" on audit_log
  for select to authenticated using (is_finance());
