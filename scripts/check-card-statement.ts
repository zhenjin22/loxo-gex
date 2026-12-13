// Offline checks for the card statement logic:  npx tsx scripts/check-card-statement.ts
// Fixture: card 9062 as printed on the BEKB/Viseca statement of 23.10.2026.
import assert from "node:assert/strict";
import {
  checkStatement,
  chooseAccount,
  merchantKey,
  buildCardEntry,
  splitByMonth,
  bookingMonth,
  entryDateFor,
  abaNinjaSlip,
  type ReadStatement,
  type ReadLine,
  type AccountRule,
  type BookableLine,
} from "../src/lib/card-statement";

const L = (
  txn_date: string,
  merchant: string,
  country: string,
  category: string | null,
  amount: number,
  fx?: { cur: string; orig: number; rate: number; fee: number }
): ReadLine => ({
  txn_date,
  value_date: null,
  merchant,
  country,
  category,
  orig_currency: fx?.cur ?? null,
  orig_amount: fx?.orig ?? null,
  fx_rate: fx?.rate ?? null,
  fee: fx?.fee ?? 0,
  amount,
  detail: null,
});

const card9062: ReadLine[] = [
  L("2026-09-23", "GITHUB, INC., SAN FRANCISCO", "US", "Services IT, programmation", 115.4, { cur: "USD", orig: 136.0, rate: 0.84021312, fee: 1.15 }),
  L("2026-09-26", "ANTHROPIC* CLAUDE TEAM, DUBLIN 4", "IE", "Logiciels informatiques", 184.7, { cur: "USD", orig: 216.2, rate: 0.84583408, fee: 1.85 }),
  L("2026-09-28", "infomaniak.com, INTERNET", "CH", "Réseaux/services informatiques", 82.4),
  L("2026-10-04", "BKG*HOTEL AT BOOKING.C, (888)850-3958", "NL", "Agences de voyage", 251.0),
  L("2026-10-04", "EASYJETKDH7K8G, FRANKFURT", "DE", "Compagnies aériennes", 200.9, { cur: "EUR", orig: 206.12, rate: 0.96490216, fee: 2.0 }),
  L("2026-10-04", "OMIO, BERLIN ALEMAN", "DE", "Agences de voyage", 89.6, { cur: "EUR", orig: 91.94, rate: 0.96490216, fee: 0.9 }),
  L("2026-10-05", "CAKE.COM, ZUG", "CH", "Logiciels informatiques", 136.0),
  L("2026-10-07", "ANTHROPIC* CLAUDE TEAM, DUBLIN 4", "IE", "Logiciels informatiques", 14.8, { cur: "USD", orig: 17.26, rate: 0.84764233, fee: 0.15 }),
  L("2026-10-08", "SNBRU AIR8223066445834, BASEL", "CH", "Compagnies aériennes", 338.65),
  L("2026-10-10", "BKG.HOTEL AT BOOKING.C, (888)850-3958", "NL", "Agences de voyage", 252.8, { cur: "EUR", orig: 263.25, rate: 0.95086204, fee: 2.5 }),
  L("2026-10-11", "VISUAL PARADIGM, 1802, LAFORD", "HK", "Logiciels informatiques", 5.15, { cur: "USD", orig: 6.0, rate: 0.85093008, fee: 0.05 }),
  L("2026-10-10", "OMIO CHF, BERLIN ALEMAN", "DE", "Agences de voyage", 28.6),
  L("2026-10-14", "infomaniak.com, INTERNET", "CH", "Réseaux/services informatiques", 13.1),
  L("2026-10-13", "MICROSOFT SCHWEIZ GMBH, WALLISELLEN", "CH", "Ordinateurs et logiciels", 61.6),
];

const statement: ReadStatement = {
  statement_date: "2026-10-23",
  card_account: "1107 5670 7063 2789",
  previous_balance: 7678.7,
  payments: 7678.7,
  statement_total: 1774.7,
  cards: [{ last4: "9062", holder_name: "Claudio Panizza", card_total: 1774.7, lines: card9062 }],
};

// 1. A correct reading passes every check.
const good = checkStatement(statement);
assert.ok(good.ok, JSON.stringify(good.checks));
assert.deepEqual(good.warnings, [], "fx and fee lines should reconcile");

// 2. One missing line breaks the card total and the statement total.
const missing = checkStatement({ ...statement, cards: [{ ...statement.cards[0], lines: card9062.slice(1) }] });
assert.equal(missing.ok, false);
assert.equal(missing.checks.filter((c) => !c.ok).length, 1, "card check fails; statement check uses printed card total");
assert.equal(missing.checks[0].read_cents, 177470 - 11540);

// 3. A misread digit in a printed total fails the statement check.
assert.equal(checkStatement({ ...statement, statement_total: 1774.0 }).ok, false);

// 4. A misread fx amount is a warning, not a block.
const fxBad = checkStatement({
  ...statement,
  cards: [{ ...statement.cards[0], lines: card9062.map((l, i) => (i === 0 ? { ...l, orig_amount: 163.0 } : l)) }],
});
assert.ok(fxBad.ok);
assert.equal(fxBad.warnings.length, 1);

// 5. Merchant keys are stable across months.
assert.equal(merchantKey("GODADDY#7036819781, AMSTERDAM NL"), "godaddy");
assert.equal(merchantKey("GODADDY#4208304534, AMSTERDAM"), "godaddy");
assert.equal(merchantKey("ANTHROPIC* CLAUDE TEAM, DUBLIN 4 IE"), "anthropic claude team");
assert.equal(merchantKey("MICROSOFT SCHWEIZ GMBH, WALLISELLEN"), "microsoft schweiz");

// 6. Account choice: merchant rule, then category, then default.
const rules: AccountRule[] = [
  { kind: "category", pattern: "logiciel", account_number: "6580" },
  { kind: "category", pattern: "agences de voyage", account_number: "6640" },
  { kind: "category", pattern: "aérienne", account_number: "6640" },
  { kind: "merchant", pattern: "move mobility", account_number: "6210" },
  { kind: "merchant", pattern: "anthropic", account_number: "6580" },
  { kind: "merchant", pattern: "anthropic claude team", account_number: "6590" },
];
assert.deepEqual(chooseAccount({ merchant: "MOVE Mobility SA, Granges-Paccot", category: null }, rules, "6790"), { account: "6210", source: "merchant rule" });
assert.equal(chooseAccount({ merchant: "ANTHROPIC* CLAUDE TEAM", category: "Logiciels" }, rules, "6790").account, "6590");
assert.equal(chooseAccount({ merchant: "EASYJET", category: "Compagnies aeriennes" }, rules, "6790").account, "6640");
assert.equal(chooseAccount({ merchant: "GROUPS AG", category: null }, [...rules, { kind: "merchant", pattern: "ups", account_number: "6513" }], "6790").account, "6790");
assert.equal(chooseAccount({ merchant: "UPS Schweiz", category: null }, [...rules, { kind: "merchant", pattern: "ups", account_number: "6513" }], "6790").account, "6513");
assert.deepEqual(chooseAccount({ merchant: "Unknown", category: "Something else" }, rules, "6790"), { account: "6790", source: "default" });

// 7. The journal entry balances; VAT only from a matched Swiss CHF receipt.
const bookable: BookableLine[] = card9062.map((l, i) => ({
  id: String(i),
  txn_date: l.txn_date,
  description: l.merchant,
  holder: "Claudio Panizza",
  amount_cents: Math.round(l.amount * 100),
  fee_cents: Math.round(l.fee * 100),
  orig_currency: l.orig_currency,
  orig_amount_cents: l.orig_amount != null ? Math.round(l.orig_amount * 100) : null,
  fx_rate: l.fx_rate,
  country: l.country,
  account_number: chooseAccount(l, rules, "6790").account,
  status: i === 13 ? "matched" : i === 6 ? "no_receipt" : i === 0 ? "matched" : "unmatched",
  receipt_vat_cents: i === 13 ? 462 : i === 0 ? 900 : null, // Microsoft CH 8.1%; GitHub is US -> no claim
  receipt_currency: "CHF",
  receipt_vat_rate: 8.1,
}));
// a refund
bookable.push({ ...bookable[2], id: "r", amount_cents: -2000, status: "matched", receipt_vat_cents: 150 });

const entry = buildCardEntry(bookable, { clearing: "2110", input_vat: "1171", fees: "6940", default: "6790", accrual: "2300" }, "23.10.2026");
const dr = entry.lines.reduce((s, l) => s + l.debit_cents, 0);
const cr = entry.lines.reduce((s, l) => s + l.credit_cents, 0);
assert.equal(dr, cr, "entry balances");
assert.equal(entry.total_cents, 177470 - 2000);
assert.equal(entry.fee_cents, 115 + 185 + 200 + 90 + 15 + 250 + 5);
assert.equal(entry.vat_cents, 462 - 150);
assert.ok(entry.lines.some((l) => l.account_number === "2110" && l.credit_cents === 175470));
assert.ok(entry.lines.some((l) => l.account_number === "6940" && l.debit_cents === 860));
assert.ok(entry.lines.every((l) => (l.debit_cents > 0) !== (l.credit_cents > 0)), "every line one-sided");
assert.equal(entry.missing_receipts, 11);

// ---- slip: summed by account and VAT code, still balanced, VAT kept with its account
const slip = abaNinjaSlip(entry.lines, { input_vat: "1171" });
assert.equal(slip.reduce((s, r) => s + r.gross_cents, 0), 0, "slip balances");
assert.ok(!slip.some((r) => r.account_number === "1171"), "input VAT sits with its expense account");
assert.equal(slip.reduce((s, r) => s + r.vat_cents, 0), entry.vat_cents);
const ms = slip.find((r) => r.vat_code === "IP 8.1%" && r.vat_cents === 462)!;
assert.ok(ms && ms.gross_cents === ms.net_cents + 462, "gross = net + VAT");
assert.ok(slip.length < entry.lines.length, "fewer lines to key");

// ---- cutoff: purchase month, start month for older charges, never a closed month
const cut = { start: "2026-10-01" };
assert.equal(bookingMonth("2026-09-22", "2026-10-23", cut, new Set()), "2026-10");
assert.equal(bookingMonth("2026-10-25", "2026-11-23", cut, new Set()), "2026-10");
assert.equal(bookingMonth("2026-10-25", "2026-11-23", cut, new Set(["2026-10"])), "2026-11");
assert.equal(entryDateFor("2026-10", "2026-11-23"), "2026-10-31");
assert.equal(entryDateFor("2026-11", "2026-11-23"), "2026-11-23");
assert.equal(entryDateFor("2026-02", "2027-03-23"), "2026-02-28");
const nov = splitByMonth(
  [{ txn_date: "2026-11-02" }, { txn_date: "2026-10-23" }, { txn_date: "2026-10-31" }, { txn_date: "2026-11-22" }],
  "2026-11-23",
  cut
);
assert.deepEqual(nov.map((g) => [g.month, g.entry_date, g.lines.length]), [["2026-10", "2026-10-31", 2], ["2026-11", "2026-11-23", 2]]);
const oct = splitByMonth([{ txn_date: "2026-09-22" }, { txn_date: "2026-10-05" }], "2026-10-23", cut);
assert.deepEqual(oct.map((g) => [g.month, g.entry_date, g.lines.length]), [["2026-10", "2026-10-23", 2]]);

console.log("card statement checks: all passed");

// ---- mixed VAT rates (Migros: 2.6% food, 8.1% the rest): one booking per rate
{
  const migros: BookableLine = {
    id: "m", txn_date: "2026-10-09", description: "Migros MM Fribourg", holder: "Amin", amount_cents: 16450, fee_cents: 0,
    orig_currency: null, orig_amount_cents: null, fx_rate: null, country: "CH", account_number: "6500", status: "matched",
    receipt_vat_cents: 485, receipt_currency: "CHF", receipt_vat_rate: null,
    receipt_vat_lines: [{ rate: 2.6, vat_cents: 266, gross_cents: 10497 }, { rate: 8.1, vat_cents: 219, gross_cents: 2923 }],
  };
  const e = buildCardEntry([migros], { clearing: "2110", input_vat: "1171", fees: "6940", default: "6790", accrual: "2300" }, "x");
  const s = abaNinjaSlip(e.lines, { input_vat: "1171" });
  const r26 = s.find((r) => r.vat_code === "IP 2.6%")!;
  const r81 = s.find((r) => r.vat_code === "IP 8.1%")!;
  const free = s.find((r) => r.account_number === "6500" && !r.vat_code)!;
  assert.deepEqual([r26.vat_cents, r26.gross_cents], [266, 10497]);
  assert.deepEqual([r81.vat_cents, r81.gross_cents], [219, 2923]);
  assert.equal(free.gross_cents, 16450 - 10497 - 2923, "untaxed part (e.g. deposit) without code");
  assert.equal(s.reduce((a, r) => a + r.gross_cents, 0), 0);
  // VAT table that does not add up: no split, one line
  const bad = buildCardEntry([{ ...migros, receipt_vat_lines: [{ rate: 2.6, vat_cents: 100, gross_cents: null }, { rate: 8.1, vat_cents: 100, gross_cents: null }] }],
    { clearing: "2110", input_vat: "1171", fees: "6940", default: "6790", accrual: "2300" }, "x");
  assert.equal(bad.lines.filter((l) => l.account_number === "1171").length, 1);
  console.log("mixed VAT checks: all passed");
}

// ---- month-end accrual: earlier month on 2300, statement entry takes it over into 2110
{
  const acc = { clearing: "2110", input_vat: "1171", fees: "6940", default: "6790", accrual: "2300" };
  const oct = buildCardEntry([bookable[1]], acc, "23.11.2026", { accrual: true });
  assert.ok(oct.lines.some((l) => l.account_number === "2300" && l.credit_cents === bookable[1].amount_cents));
  assert.ok(!oct.lines.some((l) => l.account_number === "2110"), "accrual does not touch the card liability");
  const nov = buildCardEntry([bookable[2]], acc, "23.11.2026", {
    accrualTransfer: { cents: bookable[1].amount_cents, description: "taken over" },
  });
  assert.ok(nov.lines.some((l) => l.account_number === "2300" && l.debit_cents === bookable[1].amount_cents));
  assert.ok(nov.lines.some((l) => l.account_number === "2110" && l.credit_cents === bookable[1].amount_cents + bookable[2].amount_cents),
    "2110 gets the whole statement");
  for (const e of [oct, nov]) assert.equal(e.lines.reduce((a, l) => a + l.debit_cents - l.credit_cents, 0), 0);
  console.log("accrual checks: all passed");
}
