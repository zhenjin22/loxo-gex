-- =========================================================
-- 0007_receipt_inbox.sql — batch receipt upload & auto-matching
--
--   Drop a folder of receipts; each one is read, then matched
--   against open card lines. The statement-cutoff case is the
--   normal case, not an error: a receipt dated after the last
--   imported transaction simply waits, and is re-matched
--   automatically when the next statement is imported.
-- =========================================================

create type receipt_status as enum (
  'pending',     -- uploaded, not read yet
  'processing',  -- being read
  'matched',     -- linked to a statement line
  'review',      -- candidates found, a human must pick
  'waiting',     -- no line yet, and no statement covers this date — normal
  'unmatched',   -- no line, and the covering statement IS imported — needs a human
  'duplicate',   -- same file already uploaded
  'failed',      -- unreadable / not a receipt
  'dismissed'    -- human decided it is not a card expense
);

create table receipt_uploads (
  id uuid primary key default gen_random_uuid(),
  uploaded_by uuid not null references profiles (id),
  uploaded_at timestamptz not null default now(),
  original_filename text not null default '',
  file_path text not null,                    -- bucket 'receipts'
  file_hash text not null,                    -- sha256 of the bytes, for dedupe
  mime_type text,
  status receipt_status not null default 'pending',

  -- what the model read off the document
  extracted jsonb,                            -- {merchant,date,total_cents,currency,vat_rate,vat_cents,card_last4,doc_type,confidence}
  extraction_model text,                      -- provenance, e.g. 'claude-opus-5'
  suggested_expense_type_id uuid references expense_types (id),

  -- matching outcome
  matched_line_id uuid references statement_lines (id) on delete set null,
  match_score numeric,
  match_reason text,
  candidates jsonb,                           -- ranked alternates for the review UI
  auto_matched boolean not null default false,
  resolved_at timestamptz,
  dismiss_reason text,
  error text,
  attempts integer not null default 0
);

-- one upload per file per person; re-dropping the same folder is free and silent
create unique index receipt_uploads_hash_idx on receipt_uploads (uploaded_by, file_hash);
create index receipt_uploads_status_idx on receipt_uploads (status);
create index receipt_uploads_uploader_idx on receipt_uploads (uploaded_by);
create index receipt_uploads_line_idx on receipt_uploads (matched_line_id);

create trigger audit_receipt_uploads after insert or update or delete on receipt_uploads
  for each row execute function public.audit_trigger();

alter table receipt_uploads enable row level security;

-- Mirrors card-line privacy: your own uploads, everything for finance.
create policy "receipts: read own or finance" on receipt_uploads
  for select to authenticated
  using (uploaded_by = auth.uid() or is_finance());

create policy "receipts: insert own" on receipt_uploads
  for insert to authenticated
  with check (uploaded_by = auth.uid() or is_finance());

create policy "receipts: update own or finance" on receipt_uploads
  for update to authenticated
  using (uploaded_by = auth.uid() or is_finance())
  with check (uploaded_by = auth.uid() or is_finance());

create policy "receipts: delete own or finance" on receipt_uploads
  for delete to authenticated
  using (uploaded_by = auth.uid() or is_finance());

-- ---------- statement coverage ----------
-- "How far do we have transactions for this card?" — the answer to
-- "should this receipt have matched by now?". Derived from imported lines,
-- so no cutoff day needs configuring and a changed bank cycle self-corrects.
-- security_invoker: the view must respect the caller's RLS, so a cardholder
-- sees coverage for their own card only.
create or replace view card_coverage with (security_invoker = true) as
  select s.card_id,
         max(l.txn_date) as covered_until,
         count(*)        as line_count
    from statements s
    join statement_lines l on l.statement_id = s.id
   group by s.card_id;
