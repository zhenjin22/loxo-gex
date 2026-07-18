-- =========================================================
-- 0003_storage.sql — private buckets for receipts & invoices
-- Access is via signed URLs only; uploads by any authenticated user.
-- =========================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('receipts', 'receipts', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf']),
  ('invoices', 'invoices', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

create policy "docs: authenticated upload"
  on storage.objects for insert to authenticated
  with check (bucket_id in ('receipts', 'invoices'));

-- read needed so authenticated users can create signed URLs / previews;
-- buckets stay private (no anonymous access).
create policy "docs: authenticated read"
  on storage.objects for select to authenticated
  using (bucket_id in ('receipts', 'invoices'));

create policy "docs: owner or finance replace"
  on storage.objects for update to authenticated
  using (bucket_id in ('receipts', 'invoices') and (owner = auth.uid() or public.is_finance()));

create policy "docs: owner or finance delete"
  on storage.objects for delete to authenticated
  using (bucket_id in ('receipts', 'invoices') and (owner = auth.uid() or public.is_finance()));
