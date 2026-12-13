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
   - `supabase/migrations/0008_roles.sql` — read-only `auditor` role
   - `supabase/migrations/0009_ledger.sql` — general ledger (entities, chart, journal, periods, vouchers, FX)
   - `supabase/migrations/0010_imports.sql` — AbaNinja shadow ledger, Clockify timesheets
   - `supabase/seed.sql` — expense types (Swiss PME account codes), cost centers, settings
   - `supabase/seed_loxo.sql` — LOXO SA (CHF) and LOXO GmbH (EUR), Clockify project treatment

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

## Card statements from the bank PDF

Card statements → **Statement PDF**. Finance drops the monthly BEKB / Viseca
statement (one PDF, all cardholders). Nobody types lines or maps columns.

1. The PDF is stored in the private `statements` bucket and registered as a
   voucher (`documents`, SHA-256, kept 10 years). The same file twice is
   recognised and not read again.
2. Claude reads the scanned pages (`src/lib/statement-pdf.ts`) into cards and
   lines: dates, merchant, issuer category, original currency and amount,
   conversion rate, the 1% processing fee, and the CHF amount.
3. Every card total and the statement total (previous balance − payments +
   card totals) are compared with the sum of the lines read
   (`checkStatement` in `src/lib/card-statement.ts`). If one differs the page
   reads the PDF a second time, more carefully. A statement that still does
   not add up can only be imported with a written reason, which is stored.
4. **Import lines** creates one statement per card for the statement month,
   creates unknown cards, gives each line to its cardholder, chooses the
   booking account (merchant rule → issuer category → 6790) and matches the
   receipts already uploaded.
5. Finance can change a line's account; the choice is saved as a merchant
   rule (`card_account_rules`) and applied to that merchant from then on.
6. **Prepare journal entries** creates one draft per month of purchase
   (cutoff below): Dr expense (net) per line, Dr 1171 input VAT only where a
   matched Swiss receipt shows VAT, Dr 6940 for the fees, Cr 2110 card
   liability. Lines without a receipt are booked gross with no VAT claim.
   Each line records the entry that booked it (`statement_lines.journal_entry_id`),
   so a charge is never booked twice; a draft is rebuilt only if its figures
   changed. The LSV debit (Dr 2110 / Cr 1020) comes from the bank statement.
7. Each entry shows a **slip for AbaNinja**: the entry summed by account and
   VAT code (net, input VAT, gross; one credit on 2110), with a CSV. After
   keying it, Marylène enters AbaNinja's document number and posts; the
   number is kept on the entry (`journal_entries.external_ref`).

### Cutoff

A card charge is an expense of the month it was made in, whatever the
statement date. The statement of 23.11 carries 23.10–22.11: charges of
October go into an accrual dated 31.10 (Dr expense / Cr 2300 Charges à
payer: on 31.10 they are not billed yet), those of November into the
statement entry dated 23.11, which also takes the accrual over
(Dr 2300 / Cr 2110). 2110 therefore always equals what the statements
billed, and the LSV debit clears it exactly. Charges before `card_cutoff.start` (2026-10-01, the first month run
here) are booked in that month; a charge whose month is already closed goes
into the statement's month.

### Month close

Close (`/close`) for a month, in order: the next statement (covering the
month's last day) must be imported; the month's card entries are brought up
to date with the receipts that came in; every card entry of the month must
be posted (keyed in AbaNinja); then the month's charges are locked, with a
written reason if some still have no receipt (`month_closes`). Purchases and
expense claims are locked by document date as before. Reopening needs a
reason; posted entries stay posted and are corrected by reversal.

Offline checks: `npx tsx scripts/check-card-statement.ts`.
Migrations: `0011_card_statements.sql`, `0012_small_amounts_digest.sql`, `0013_card_cutoff_close.sql`, `0014_card_accrual.sql`. The read route needs
`ANTHROPIC_API_KEY` and runs up to 300 s.

## Books (general ledger)

Finance and admin keep the books under **Books**; an `auditor` user gets the same screens read-only.
Two companies: LOXO SA (CHF, books of record still in AbaNinja during the parallel run) and LOXO GmbH
(EUR, kept by the Steuerberaterin in DATEV).

- **Trial balance** per company and date range, drill-down to each account's movements.
- **Journal**: entries start as drafts and are posted with `post_journal_entry()`. The database refuses
  an entry that does not balance, posts into a closed period, or is posted by its own preparer when it is
  a judgement entry (manual, opening, timesheet, depreciation, FX revaluation, consolidation — list in
  `settings.four_eyes_sources`). A posted entry never changes; it is reversed by a mirror entry with a
  reason. Each posted entry carries a SHA-256 fingerprint chained to the previous one —
  *Periods → Verify ledger integrity* recomputes the chain.
- **Periods**: close a month (refused while drafts remain); only an admin reopens, with a reason.
- **AbaNinja parallel run**: upload AbaNinja's *Extraits de compte* export (all accounts → Excel). The app
  creates missing accounts with AbaNinja's numbers and names, can draft the opening-balance entry from the
  carried-forward balances, and compares its balances with AbaNinja's account by account at any date.
  Switch-over criterion: three consecutive months without unexplained differences.
- **Timesheets**: upload Clockify's detailed report (Excel). Each Clockify project is treated as internal
  development (capitalised), external project / grant, management or other; the choice is remembered.
  Hours on internal development × each person's hourly cost (finance-only table; people without a rate are
  valued at the average and flagged) give a draft entry **Dr 1740 / Cr 3611**. Dates that Excel turned into
  US month/day are detected and swapped back.
- **Vouchers** (`documents`) store where a file lives (SharePoint) and its SHA-256; they cannot be deleted
  or swapped, and carry a retain-until date 10 years after the fiscal year (OR 958f, GeBüV, MWSTG 70).

Tests: `supabase/tests/ledger_rules.sql` exercises every rule above on a plain Postgres
(load `supabase/tests/supabase_stubs.sql`, the migrations and the seeds first).
`npx tsx scripts/check-parsers.ts <abaninja.xlsx> <clockify.xlsx>` runs the parsers on real exports.

## Guarantees

- Every mutation is audit-logged by DB triggers (actor, before/after diff).
- Posted journal entries are immutable and hash-chained; closed periods refuse postings; vouchers are never deleted.
- Locked rows reject updates at the database level (trigger) for everyone except
  finance/admin; unlock actions are themselves audit-logged.
- Storage buckets are private; documents are only reachable via signed URLs.
