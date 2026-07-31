# Purchasing & Cards

Web app for a ~20-person Swiss SME: external purchasing and company credit card
reconciliation. Philosophy: light validation, capture at purchase time, control after
the fact. No approval workflows — finance reviews and locks months after the fact. The one
deliberate exception is employee expense claims at or above a configurable threshold, which
need a single approval click by someone other than the claimant.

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
   - `supabase/migrations/0005_reimbursements.sql` — employee expense claims
   - `supabase/migrations/0006_card_line_privacy.sql` — card lines private to the cardholder
   - `supabase/migrations/0007_receipt_inbox.sql` — batch receipt upload + auto-matching
   - `supabase/seed.sql` — expense types (Swiss PME account codes), cost centers, settings

2. **Environment**: copy `.env.example` to `.env.local` and fill in the project URL,
   anon key, and service role key. Add `ANTHROPIC_API_KEY` to use the receipt inbox —
   without it, batch upload stores files but cannot read or match them.

3. **Seed users & cards** (1 admin, 2 employees, 3 cards):

   ```bash
   npm install
   npm run seed:users
   ```

   Logins: `admin@example.com` / `admin1234`, `erin@example.com` / `erin1234`,
   `sam@example.com` / `sam1234`. Change these immediately for real use.

   Give at least **two** people the finance or admin role: nobody may approve their own
   expense claim, so a one-person finance team would be stuck on its own claims.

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
- **Reconcile** (everyone): card lines are **private to the cardholder** — imported lines
  land on the holder, and only they, finance and admin can see them. If a colleague made
  the purchase, the holder either collects the receipt or assigns that single line to them
  (the only way it becomes visible to that person). Reconcile = receipt upload + expense
  type (VAT pre-filled) + optional cost center; the "no receipt" path requires a short
  justification — never blocks. Receipt-first flow suggests lines within ± CHF 0.05
  and ± 5 days.
- **Receipt inbox** (everyone): drop a whole folder of receipts at once. Each PDF or
  photo is read by Claude (`claude-opus-5`, structured JSON output) for merchant, date,
  total, currency, VAT, card last-4 and a suggested expense type, then matched against
  open card lines. **Amount is a gate, not a score** — a line is only a candidate if the
  money lines up; date proximity, merchant-name overlap and card last-4 then rank the
  survivors. A receipt auto-attaches only when one candidate is strong and no runner-up
  is close, so an ambiguous pair always goes to a human rather than being guessed.
  **The statement-cutoff case is handled explicitly**: a receipt dated beyond the last
  imported transaction is *waiting*, not *unmatched*, and every waiting receipt is
  re-matched automatically when the next statement is imported — matching is pure
  arithmetic on already-extracted data, so it is instant and free. Unresolved receipts
  show their age, and each has three closing moves (link by hand, dismiss with a reason,
  delete) so the inbox cannot silt up. Month close reports both sides: lines without
  receipts, and receipts without lines.
- **Expense claims** (everyone): a multi-line expense note replacing the signed Excel —
  date, purpose with supplier, receipt photo, foreign currency with an exchange rate, or
  private-car kilometres at the configured rate (no receipt, the route is the record). VAT
  defaults to 0% and is forced to 0 on foreign lines, since foreign VAT is not reclaimable
  in Switzerland. Submit → the note lands in finance's payout queue; claims at or above the
  approval threshold (default CHF 200) need one approval click first, and **nobody can
  approve their own claim** (enforced by a database constraint). Finance pays one transfer
  per note using the claim number as the payment reference, so the bank line matches exactly
  one claim; a payment-list CSV (reference, claimant, IBAN, amount, purpose) supports the
  e-banking run. Employees maintain their payout IBAN under *My account*.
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
