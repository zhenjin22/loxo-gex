// Shared ledger helpers (server and client safe).

export type Entity = { id: string; code: string; name: string; base_currency: string; books_of_record: string };
export type Account = { id: string; entity_id: string; number: string; name: string; class: string; active: boolean };

export type DraftLine = {
  account_id: string;
  debit_cents: number;
  credit_cents: number;
  description?: string;
  project_id?: string | null;
  cost_center_id?: string | null;
  vat_code?: string | null;
};

export const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual",
  opening: "Opening balance",
  purchase: "Purchase invoice",
  card: "Card line",
  expense_claim: "Expense claim",
  bank: "Bank",
  ar_invoice: "Customer invoice",
  payroll: "Payroll",
  timesheet: "Timesheet capitalisation",
  depreciation: "Depreciation",
  fx_reval: "FX revaluation",
  consolidation: "Consolidation",
  reversal: "Reversal",
};

/** Debit-positive balance shown the way accountants read it. */
export function sideLabel(cents: number) {
  return cents === 0 ? "" : cents > 0 ? "Dr" : "Cr";
}

export function yearStart(d = new Date()) {
  return `${d.getFullYear()}-01-01`;
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function lastDayOfMonth(period: string) {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function balanceOf(lines: { debit_cents: number; credit_cents: number }[]) {
  const debit = lines.reduce((s, l) => s + (l.debit_cents || 0), 0);
  const credit = lines.reduce((s, l) => s + (l.credit_cents || 0), 0);
  return { debit, credit, difference: debit - credit };
}
