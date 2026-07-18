# Purchasing & Cards

Web app for a ~20-person Swiss SME: external purchasing and company credit card
reconciliation. Philosophy: light validation, capture at purchase time, control after
the fact. No approval workflows — finance reviews and locks months after the fact.

## Stack

- Next.js 14 (App Router, TypeScript), deployable on Vercel
- Supabase: Postgres + RLS, Auth (email/password), Storage (private buckets `receipts`, `invoices`)
- Tailwind CSS (shadcn-style components), Papaparse, Recharts, JSZip
- Amounts stored as integer cents (CHF default, EUR supported), Swiss display format `1'234.50`

## Setup

1. **Create a Supabase project**, then run the SQL files in the SQL editor (or `supabase db push`), in order:
   - `supabase/migrations/0001_schema.sql` — enums, tables, audit + lock triggers
   - `supabase/migrations/0002_rls.sql` — row level security
   - `supabase/migrations/0003_storage.sql` — private buckets + storage policies
   - `supabase/migrations/0004_vendors.sql` — self-learning vendor directory
   - `supabase/seed.sql` — expense types (Swiss PME account codes), cost centers, settings

2. **Environment**: copy `.env.example` to `.env.local` and fill in the project URL,
   anon key, and service role key.

3. **Seed users & cards** (1 admin, 2 employees, 3 cards):

   ```bash
   npm install
   npm run seed:users
   ```

   Logins: `admin@example.com` / `admin1234`, `erin@example.com` / `erin1234`,
   `sam@example.com` / `sam1234`. Change these immediately for real use.

4. **Run**: `npm run dev` → http://localhost:3000

5. **Deploy**: push to Vercel, set the three env vars. In Supabase Auth settings, add
   your Vercel domain to the allowed redirect URLs.

## How it works

- **Vendors**: learned automatically from saved purchases; the vendor field autocompletes
  and pre-fills payment details, expense type, cost center, VAT and currency. "Repeat
  purchase" on a purchase detail page clones everything except amounts, dates, invoice
  number and file. Admin → Vendors to tidy the directory.
- **Purchases**: single-screen form (< 1 min): vendor, dates, gross + VAT rate
  (8.1/2.6/3.8/0%) with live net/VAT computation (both editable), category
  (tool/asset/general — assets ≥ threshold require description + useful life), expense
  type → account code, IBAN (mod-97 validated) or Swiss QR reference (27 digits,
  mod-10 check digit), invoice upload (drag-drop or phone camera).
- **To pay** (finance): open purchases by due date, overdue highlighted, expandable rows
  with invoice link and copyable IBAN/QR-ref, single and bulk "mark paid".
- **Statements** (finance): CSV import with column mapper (preview of first 5 rows,
  debit-sign toggle, mapping saved per card), duplicate warning on date+amount+description.
- **Reconcile** (everyone): my lines + unclaimed lines across all cards ("This was me"
  claim), cardholder/finance can assign; reconcile = receipt upload + expense type
  (VAT pre-filled) + optional cost center; "no receipt" path requires a short
  justification — never blocks. Receipt-first flow suggests lines within ± CHF 0.05
  and ± 5 days.
- **Month close** (finance): completion per person with copyable nudge list; close
  validates no unmatched lines (explicit override available), locks all lines and
  purchases of the period, stamps `accounting_period`. Reopen is possible and audit-logged.
- **Review dashboard** (finance): missing documents, possible duplicates, fixed-asset
  register, spend charts; audit log (admin).
- **Exports**: per period and module, semicolon CSV
  (`date;document_no;vendor_or_description;account_code;cost_center;currency;amount_net;vat_rate;vat_amount;amount_gross;person;paid_at;file_link`)
  with 30-day signed URLs, plus a ZIP of all documents named
  `YYYY-MM_<vendor-or-desc>_<gross>.<ext>`. The export code is isolated in
  `src/lib/export.ts` (`collectExport` → rows/docs) so an AbaNinja API push can be
  added later behind the same interface.

## Guarantees

- Every mutation is audit-logged by DB triggers (actor, before/after diff).
- Locked rows reject updates at the database level (trigger) for everyone except
  finance/admin; unlock actions are themselves audit-logged.
- Storage buckets are private; documents are only reachable via signed URLs.
