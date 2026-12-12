import { headerIndex, toCents, toIsoDate, toText, type Sheet } from "./xlsx";

// Parser for AbaNinja's "Extraits de compte" export: one worksheet per account,
// named "Compte <number> <name>" (name cut at Excel's 31-char limit), a header
// row, a "Report de solde" row with the carried-forward balance, then the lines.
// Balances are debit-positive (assets positive, liabilities negative).

export type AbaLine = {
  account_number: string;
  line_date: string;
  text: string;
  counter_account: string | null;
  reference: string | null;
  doc_no: string | null;
  debit_cents: number;
  credit_cents: number;
  balance_cents: number | null;
  currency: string | null;
  vat_code: string | null;
  fx_rate: number | null;
  fc_currency: string | null;
  fc_debit_cents: number | null;
  fc_credit_cents: number | null;
  partner: string | null;
  author: string | null;
  entered_on: string | null;
  booking_state: string | null;
};

export type AbaAccount = {
  number: string;
  name: string;
  opening_cents: number;
  closing_cents: number;
  currency: string | null;
};

export type AbaParseResult = {
  accounts: AbaAccount[];
  lines: AbaLine[];
  date_from: string | null;
  date_to: string | null;
  warnings: string[];
};

const SHEET_RE = /^Compte\s+(\d{3,6})\s+(.*)$/;
const COUNTER_RE = /^(\d{3,6})\s+(.+)$/;

export function parseAbaNinja(sheets: Sheet[]): AbaParseResult {
  const accounts: AbaAccount[] = [];
  const lines: AbaLine[] = [];
  const warnings: string[] = [];
  const fullNames = new Map<string, string>(); // from "4400 Charges pour prestations de service A"

  for (const sheet of sheets) {
    const m = sheet.name.match(SHEET_RE);
    if (!m) continue;
    const number = m[1];
    const header = sheet.rows[0] ?? [];
    const col = {
      date: headerIndex(header, "Date"),
      text: headerIndex(header, "Texte d'écriture"),
      counter: headerIndex(header, "Compte de contre-partie"),
      ref: headerIndex(header, "Référence"),
      no: headerIndex(header, "N°"),
      debit: headerIndex(header, "Débit"),
      credit: headerIndex(header, "Crédit"),
      balance: headerIndex(header, "Solde"),
      currency: headerIndex(header, "Monnaie"),
      vat: headerIndex(header, "TVA"),
      fx: headerIndex(header, "Taux de change"),
      fcCur: headerIndex(header, "Monnaie du cours de change"),
      fcDebit: headerIndex(header, "ME Débit"),
      fcCredit: headerIndex(header, "ME Crédit"),
      partner: headerIndex(header, "Partenaire commercial"),
      author: headerIndex(header, "Auteur"),
      entered: headerIndex(header, "Date de saisie"),
      state: headerIndex(header, "Genre d'imputation"),
    };
    if (col.date < 0 || col.debit < 0 || col.credit < 0) {
      warnings.push(`${sheet.name}: header not recognised, sheet skipped`);
      continue;
    }
    const get = (r: unknown[], i: number) => (i >= 0 ? (r[i] as Parameters<typeof toText>[0]) : null);

    let opening = 0;
    let running: number | null = null;
    let lastBalance: number | null = null;
    let currency: string | null = null;
    let sum = 0;

    for (const r of sheet.rows.slice(1)) {
      if (!r || r.every((c) => c == null || c === "")) continue;
      const first = toText(get(r, col.date));
      if (/^report de solde/i.test(first)) {
        opening = toCents(get(r, col.balance)) ?? 0;
        running = opening;
        currency = toText(get(r, col.currency)) || currency;
        continue;
      }
      if (/^solde/i.test(first)) {
        // the sheet's closing total row: its balance is AbaNinja's own closing figure
        const b = toCents(get(r, col.balance));
        if (b != null) lastBalance = b;
        continue;
      }
      const date = toIsoDate(get(r, col.date));
      if (!date) continue; // blank separator rows
      const debit = toCents(get(r, col.debit)) ?? 0;
      const credit = toCents(get(r, col.credit)) ?? 0;
      const balance = toCents(get(r, col.balance));
      const counter = toText(get(r, col.counter)) || null;
      const cm = counter?.match(COUNTER_RE);
      if (cm && (fullNames.get(cm[1])?.length ?? 0) < cm[2].length) fullNames.set(cm[1], cm[2].trim());
      const vat = toText(get(r, col.vat));
      const fx = get(r, col.fx);
      lines.push({
        account_number: number,
        line_date: date,
        text: toText(get(r, col.text)),
        counter_account: counter,
        reference: toText(get(r, col.ref)) || null,
        doc_no: toText(get(r, col.no)) || null,
        debit_cents: debit,
        credit_cents: credit,
        balance_cents: balance,
        currency: toText(get(r, col.currency)) || null,
        vat_code: vat && vat !== "-" ? vat : null,
        fx_rate: typeof fx === "number" ? fx : null,
        fc_currency: toText(get(r, col.fcCur)) || null,
        fc_debit_cents: toCents(get(r, col.fcDebit)),
        fc_credit_cents: toCents(get(r, col.fcCredit)),
        partner: toText(get(r, col.partner)) || null,
        author: toText(get(r, col.author)) || null,
        entered_on: toIsoDate(get(r, col.entered)),
        booking_state: toText(get(r, col.state)) || null,
      });
      currency ??= toText(get(r, col.currency)) || null;
      sum += debit - credit;
      if (running != null) running += debit - credit;
      if (balance != null) lastBalance = balance;
    }

    const computed = opening + sum;
    if (lastBalance != null && lastBalance !== computed) {
      warnings.push(
        `Account ${number}: AbaNinja's running balance ends at ${lastBalance / 100}, opening + movements give ${computed / 100}`
      );
    }
    accounts.push({ number, name: m[2].trim(), opening_cents: opening, closing_cents: computed, currency });
  }

  // replace names cut at 31 characters with the full name seen as a counter account
  for (const a of accounts) {
    const full = fullNames.get(a.number);
    if (full && full.length > a.name.length && full.startsWith(a.name.slice(0, 10))) a.name = full;
  }

  const dates = lines.map((l) => l.line_date).sort();
  if (accounts.length === 0) warnings.push("No 'Compte …' worksheets found — is this an AbaNinja account extract?");
  return { accounts, lines, date_from: dates[0] ?? null, date_to: dates[dates.length - 1] ?? null, warnings };
}

/** Balance of each account at a date, from a parse result (debit-positive cents). */
export function abaBalancesAt(result: AbaParseResult, asOf: string): Map<string, number> {
  const out = new Map(result.accounts.map((a) => [a.number, a.opening_cents]));
  for (const l of result.lines) {
    if (l.line_date <= asOf) out.set(l.account_number, (out.get(l.account_number) ?? 0) + l.debit_cents - l.credit_cents);
  }
  return out;
}
