// Card statement logic with no I/O: total checks, booking-account choice,
// and the draft journal entry. Kept pure so it can be tested offline.

export type ReadLine = {
  txn_date: string; // YYYY-MM-DD
  value_date: string | null;
  merchant: string;
  country: string | null; // ISO-2
  category: string | null; // issuer's category text
  orig_currency: string | null; // set only when not CHF
  orig_amount: number | null;
  fx_rate: number | null;
  fee: number; // 1% processing fee, CHF
  amount: number; // CHF charged for this transaction, fee included; refunds negative
  detail: string | null; // extra lines (passenger, ticket no.)
};

export type ReadCard = {
  last4: string;
  holder_name: string | null;
  card_total: number; // "Total carte …"
  lines: ReadLine[];
};

export type ReadStatement = {
  statement_date: string; // YYYY-MM-DD
  card_account: string | null;
  previous_balance: number;
  payments: number; // positive number: payments credited since the last statement
  statement_total: number; // "Montant total de la facture"
  cards: ReadCard[];
};

export type Check = { label: string; expected_cents: number; read_cents: number; ok: boolean };

export const cents = (x: number | null | undefined) => Math.round((Number(x) || 0) * 100);

/**
 * The statement is only accepted when every printed total equals the sum of
 * the lines we read. One misread digit anywhere breaks a check, so a passing
 * statement is a correctly read statement.
 */
export function checkStatement(s: ReadStatement): { ok: boolean; checks: Check[]; warnings: string[] } {
  const checks: Check[] = [];
  const warnings: string[] = [];

  for (const c of s.cards) {
    const sum = c.lines.reduce((t, l) => t + cents(l.amount), 0);
    checks.push({
      label: `Card ${c.last4} total`,
      expected_cents: cents(c.card_total),
      read_cents: sum,
      ok: sum === cents(c.card_total),
    });
  }

  const cardsSum = s.cards.reduce((t, c) => t + cents(c.card_total), 0);
  const due = cents(s.previous_balance) - cents(s.payments) + cardsSum;
  checks.push({
    label: "Statement total (previous balance − payments + cards)",
    expected_cents: cents(s.statement_total),
    read_cents: due,
    ok: due === cents(s.statement_total),
  });

  // Soft checks: they flag a line for a second look but never block.
  for (const c of s.cards) {
    for (const l of c.lines) {
      const charged = cents(l.amount) - cents(l.fee);
      if (l.orig_currency && l.orig_amount != null && l.fx_rate) {
        const expect = Math.round(l.orig_amount * l.fx_rate * 100);
        if (Math.abs(expect - charged) > Math.max(5, Math.abs(charged) * 0.005))
          warnings.push(
            `${c.last4} ${l.txn_date} ${l.merchant}: ${l.orig_currency} ${l.orig_amount} × ${l.fx_rate} ≠ CHF ${(charged / 100).toFixed(2)}`
          );
      }
      if (cents(l.fee) !== 0) {
        const onePct = Math.round(Math.abs(charged) / 100);
        if (Math.abs(Math.abs(cents(l.fee)) - onePct) > 2)
          warnings.push(`${c.last4} ${l.txn_date} ${l.merchant}: fee ${l.fee} is not 1% of ${(charged / 100).toFixed(2)}`);
      }
    }
  }

  return { ok: checks.every((c) => c.ok), checks, warnings };
}

/** Statement month, e.g. a statement dated 2026-10-23 belongs to 2026-10. */
export const periodOf = (date: string) => date.slice(0, 7);

// ---------- booking account ----------

export type AccountRule = { kind: "merchant" | "category"; pattern: string; account_number: string };

const NOISE = /\b(gmbh|ag|sa|sarl|inc|ltd|llc|bv|com|www|ch|de|ie|nl|us|gb|the)\b/g;

/** "ANTHROPIC* CLAUDE TEAM, DUBLIN 4 IE" -> "anthropic claude team". Used to learn and look up merchant rules. */
export function merchantKey(merchant: string): string {
  const name = merchant.split(",")[0] ?? merchant;
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/#\S*/g, " ") // GODADDY#7036819781 -> godaddy
    .replace(/\d{4,}/g, " ")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const fold = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function chooseAccount(
  line: { merchant: string; category: string | null },
  rules: AccountRule[],
  fallback: string
): { account: string; source: string } {
  const key = merchantKey(line.merchant);
  // Whole words only ("ups" must not match "groups"). Longest merchant pattern wins, so "anthropic claude team" beats "anthropic".
  const merchant = rules
    .filter((r) => r.kind === "merchant" && r.pattern && ` ${key} `.includes(` ${fold(r.pattern).trim()} `))
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
  if (merchant) return { account: merchant.account_number, source: "merchant rule" };

  const cat = fold(line.category ?? "");
  if (cat) {
    const byCat = rules
      .filter((r) => r.kind === "category" && cat.includes(fold(r.pattern)))
      .sort((a, b) => b.pattern.length - a.pattern.length)[0];
    if (byCat) return { account: byCat.account_number, source: "category" };
  }
  return { account: fallback, source: "default" };
}

// ---------- draft journal entry ----------

export type BookableLine = {
  id: string;
  txn_date: string;
  description: string;
  holder: string | null;
  amount_cents: number; // fee included
  fee_cents: number;
  orig_currency: string | null;
  orig_amount_cents: number | null;
  fx_rate: number | null;
  country: string | null;
  account_number: string | null;
  status: string; // unmatched | matched | no_receipt
  receipt_vat_cents: number | null; // from the matched receipt
  receipt_currency: string | null;
  receipt_vat_rate: number | null;
  receipt_vat_lines?: { rate: number; vat_cents: number; gross_cents: number | null }[] | null;
};

export type EntryLine = {
  account_number: string;
  debit_cents: number;
  credit_cents: number;
  description: string;
  currency?: string | null;
  fc_amount_cents?: number | null;
  fx_rate?: number | null;
  vat_code?: string | null;
};

/**
 * clearing: the card liability once the charges are on a statement (2110).
 * accrual: charges of a month whose statement comes only next month, at that
 * month's end (2300 Charges à payer); cleared into 2110 by the statement entry.
 */
export type CardAccounts = { clearing: string; input_vat: string; fees: string; default: string; accrual: string };

export type EntryOptions = {
  /** charges of a month before the statement: credit the accrual account */
  accrual?: boolean;
  /** the statement entry takes over earlier months' accruals: Dr accrual / Cr clearing */
  accrualTransfer?: { cents: number; description: string };
};

/**
 * Input VAT is claimed only from a matched receipt that shows Swiss VAT in
 * CHF. A line without a receipt (self-declaration) is booked gross, with no
 * VAT claim: that is what keeps the VAT return defensible.
 */
export function claimableVat(l: BookableLine): number {
  if (l.status !== "matched") return 0;
  if (!l.receipt_vat_cents || l.receipt_vat_cents <= 0) return 0;
  if ((l.receipt_currency ?? "CHF") !== "CHF") return 0;
  if (l.country && l.country !== "CH" && l.country !== "LI") return 0;
  const net = Math.abs(l.amount_cents - l.fee_cents);
  // A VAT figure larger than ~8.1/108.1 of the charge is a misread, not a claim.
  if (l.receipt_vat_cents > Math.round(net * 0.0750)) return 0;
  return l.receipt_vat_cents;
}

function side(account: string, signed: number, description: string, extra: Partial<EntryLine> = {}): EntryLine | null {
  if (signed === 0) return null;
  return {
    account_number: account,
    debit_cents: signed > 0 ? signed : 0,
    credit_cents: signed < 0 ? -signed : 0,
    description,
    ...extra,
  };
}

/**
 * The VAT of a charge split by the rates of its receipt, signed like the
 * charge. Used only when the receipt's VAT table adds up to the VAT claimed
 * and its taxed amounts fit inside the charge; otherwise no split.
 */
export function vatParts(l: BookableLine, signedVat: number): { rate: number; vat: number; gross: number }[] {
  const rows = (l.receipt_vat_lines ?? []).filter((r) => r.rate > 0 && r.vat_cents > 0);
  if (rows.length < 2) return [];
  const sign = signedVat < 0 ? -1 : 1;
  const sum = rows.reduce((s, r) => s + r.vat_cents, 0);
  if (Math.abs(sum - Math.abs(signedVat)) > 1) return [];
  const parts = rows.map((r) => ({
    rate: r.rate,
    vat: r.vat_cents * sign,
    gross: (r.gross_cents ?? Math.round((r.vat_cents * (100 + r.rate)) / r.rate)) * sign,
  }));
  const taxed = Math.abs(parts.reduce((s, p) => s + p.gross, 0));
  if (taxed > Math.abs(l.amount_cents - l.fee_cents) + 5) return [];
  return parts;
}

export function buildCardEntry(
  lines: BookableLine[],
  acc: CardAccounts,
  label: string,
  opts: EntryOptions = {}
): { lines: EntryLine[]; total_cents: number; vat_cents: number; fee_cents: number; missing_receipts: number } {
  const out: EntryLine[] = [];
  let vatTotal = 0;
  let feeTotal = 0;
  let total = 0;
  let missing = 0;

  const sorted = [...lines].sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.description.localeCompare(b.description));
  for (const l of sorted) {
    total += l.amount_cents;
    feeTotal += l.fee_cents;
    if (l.status === "unmatched") missing++;
    const sign = l.amount_cents < 0 ? -1 : 1;
    const vat = claimableVat(l) * sign;
    vatTotal += vat;
    const net = l.amount_cents - l.fee_cents - vat;
    const who = l.holder ? ` · ${l.holder}` : "";
    const desc = `${l.txn_date} ${l.description}${who}`.slice(0, 200);
    const account = l.account_number || acc.default;
    const fc = {
      currency: l.orig_currency,
      fc_amount_cents: l.orig_currency ? l.orig_amount_cents : null,
      fx_rate: l.orig_currency ? l.fx_rate : null,
    };
    const parts = vat !== 0 ? vatParts(l, vat) : [];
    if (parts.length > 1) {
      // one booking per VAT rate of the receipt, so each carries its own code;
      // what the receipt taxes at no rate (deposit, rounding) stays without code
      let rest = l.amount_cents - l.fee_cents - parts.reduce((s, p) => s + p.gross, 0);
      parts.forEach((p, i) => {
        const code = `IP ${p.rate}%`;
        // a few centimes of rounding go with the last rate rather than on a line of their own
        const extra = i === parts.length - 1 && Math.abs(rest) <= 5 ? rest : 0;
        const e = side(account, p.gross - p.vat + extra, desc, { ...fc, vat_code: code });
        if (e) out.push(e);
        const v = side(acc.input_vat, p.vat, `Input VAT · ${desc}`.slice(0, 200), { vat_code: code });
        if (v) out.push(v);
        if (extra) rest = 0;
      });
      const r = side(account, rest, desc);
      if (r) out.push(r);
      continue;
    }
    const rate = l.receipt_vat_rate ?? (l.receipt_vat_lines?.length === 1 ? l.receipt_vat_lines[0].rate : null);
    const vatCode = vat !== 0 ? `IP ${rate ?? "?"}%` : null;
    const e = side(account, net, desc, { ...fc, vat_code: vatCode });
    if (e) out.push(e);
    const v = side(acc.input_vat, vat, `Input VAT · ${desc}`.slice(0, 200), { vat_code: vatCode });
    if (v) out.push(v);
  }
  const f = side(acc.fees, feeTotal, `Foreign currency processing fees 1% · ${label}`);
  if (f) out.push(f);
  if (opts.accrual) {
    const a = side(acc.accrual, -total, `Card charges not yet billed, statement ${label}`);
    if (a) out.push(a);
  } else {
    const t = opts.accrualTransfer?.cents ?? 0;
    const tr = side(acc.accrual, t, opts.accrualTransfer?.description ?? "");
    if (tr) out.push(tr);
    const c = side(acc.clearing, -(total + t), `Card statement ${label}`);
    if (c) out.push(c);
  }

  return { lines: out, total_cents: total, vat_cents: vatTotal, fee_cents: feeTotal, missing_receipts: missing };
}

// ---------- cutoff ----------

export type CardCutoff = { start: string }; // first day booked in this system, YYYY-MM-DD

const monthOf = (d: string) => d.slice(0, 7);

export function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(d).padStart(2, "0")}`;
}

/**
 * The month a card line is booked in: the month of the purchase. Purchases
 * before the cutoff start belong to the start month (the earlier months were
 * booked elsewhere), and a purchase whose month is already closed goes to
 * the statement's month — never into a closed month.
 */
export function bookingMonth(txnDate: string, statementDate: string, cutoff: CardCutoff, closed: Set<string>): string {
  const start = monthOf(cutoff.start);
  let m = txnDate < cutoff.start ? start : monthOf(txnDate);
  if (closed.has(m)) m = monthOf(statementDate);
  return m;
}

/** The date of a month's entry: its last day, or the statement date if earlier. */
export function entryDateFor(month: string, statementDate: string): string {
  const last = lastDayOfMonth(month);
  return last < statementDate ? last : statementDate;
}

export function splitByMonth<T extends { txn_date: string }>(
  lines: T[],
  statementDate: string,
  cutoff: CardCutoff,
  closed: Set<string> = new Set()
): { month: string; entry_date: string; lines: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const l of lines) {
    const m = bookingMonth(l.txn_date, statementDate, cutoff, closed);
    groups.set(m, [...(groups.get(m) ?? []), l]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, ls]) => ({ month, entry_date: entryDateFor(month, statementDate), lines: ls }));
}

// ---------- AbaNinja slip ----------

export type SlipRow = {
  account_number: string;
  vat_code: string | null;
  net_cents: number; // signed: debit positive
  vat_cents: number;
  gross_cents: number;
  lines: number;
};

/**
 * The entry summed by account and VAT code, to key into AbaNinja in a few
 * lines instead of one per card charge. The input VAT of each charge is kept
 * with its expense account, so the slip shows net, VAT and gross per account
 * and rate; the card liability is one credit line.
 */
export function abaNinjaSlip(
  lines: { account_number: string; debit_cents: number; credit_cents: number; vat_code?: string | null; description: string }[],
  acc: Pick<CardAccounts, "input_vat">
): SlipRow[] {
  const expenseAccountByDesc = new Map<string, string>();
  for (const l of lines) if (l.account_number !== acc.input_vat) expenseAccountByDesc.set(l.description, l.account_number);

  const rows = new Map<string, SlipRow>();
  const row = (account: string, code: string | null) => {
    const k = `${account}|${code ?? ""}`;
    let r = rows.get(k);
    if (!r) rows.set(k, (r = { account_number: account, vat_code: code, net_cents: 0, vat_cents: 0, gross_cents: 0, lines: 0 }));
    return r;
  };
  for (const l of lines) {
    const signed = l.debit_cents - l.credit_cents;
    const code = l.vat_code ?? null;
    if (l.account_number === acc.input_vat) {
      const desc = l.description.replace(/^Input VAT · /, "");
      const r = row(expenseAccountByDesc.get(desc) ?? acc.input_vat, code);
      r.vat_cents += signed;
      r.gross_cents += signed;
    } else {
      const r = row(l.account_number, code);
      r.net_cents += signed;
      r.gross_cents += signed;
      r.lines++;
    }
  }
  return [...rows.values()]
    .filter((r) => r.gross_cents !== 0)
    .sort((a, b) => {
      const da = a.gross_cents > 0 ? 0 : 1;
      const db = b.gross_cents > 0 ? 0 : 1;
      return da - db || a.account_number.localeCompare(b.account_number) || (a.vat_code ?? "").localeCompare(b.vat_code ?? "");
    });
}
