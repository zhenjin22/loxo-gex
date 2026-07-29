-- =========================================================
-- 0006_card_line_privacy.sql
--   Card lines become private to the cardholder.
--
--   Supersedes the original "any employee may browse and claim
--   unclaimed lines across all cards" rule: with three named
--   cardholders, the holder is accountable for their own card and
--   chases colleagues for receipts themselves. A colleague only
--   ever sees a line if the holder (or finance) assigns it to them.
--
--   Visibility after this migration:
--     · lines where I am the spender
--     · every line on a card I hold
--     · everything, for finance and admin
-- =========================================================

-- ---------- read ----------
drop policy if exists "lines: read" on statement_lines;

create policy "lines: read" on statement_lines
  for select to authenticated
  using (
    spender_id = auth.uid()
    or exists (
      select 1 from cards c
      join statements s on s.card_id = c.id
      where s.id = statement_id and c.holder_id = auth.uid()
    )
    or is_finance()
  );

-- ---------- update ----------
-- USING no longer contains `spender_id is null`, so a non-holder can no
-- longer claim a stray line. A colleague the holder assigned a line to
-- still matches `spender_id = auth.uid()` and can upload the receipt,
-- but cannot hand it back (the WITH CHECK would fail on a null spender).
drop policy if exists "lines: update" on statement_lines;

create policy "lines: update" on statement_lines
  for update to authenticated
  using (
    spender_id = auth.uid()
    or exists (
      select 1 from cards c
      join statements s on s.card_id = c.id
      where s.id = statement_id and c.holder_id = auth.uid()
    )
    or is_finance()
  )
  with check (
    spender_id = auth.uid()
    or exists (
      select 1 from cards c
      join statements s on s.card_id = c.id
      where s.id = statement_id and c.holder_id = auth.uid()
    )
    or is_finance()
  );

-- ---------- backfill ----------
-- Lines imported under the old rules sit unassigned; without an owner they
-- would now be visible to finance only. Hand each one to its cardholder.
-- Locked rows are skipped: enforce_lock() would reject them here, since
-- is_finance() is false when this runs outside a user session.
update statement_lines sl
   set spender_id = c.holder_id
  from statements s
  join cards c on c.id = s.card_id
 where sl.statement_id = s.id
   and sl.spender_id is null
   and c.holder_id is not null
   and sl.locked = false;
