// AbaNinja / accountant export.
// Generic CSV today; structured so an AbaNinja API push can be added later
// behind the same ExportRow interface.

import { createAdminClient } from "@/lib/supabase/server";

export type ExportRow = {
  date: string;
  document_no: string;
  vendor_or_description: string;
  account_code: string;
  cost_center: string;
  currency: string;
  amount_net: string; // francs with 2 decimals
  vat_rate: string;
  vat_amount: string;
  amount_gross: string;
  person: string;
  paid_at: string; // payment date; empty for card lines (settled via the card) and unpaid purchases
  file_link: string;
};

export type ExportDoc = {
  bucket: "invoices" | "receipts";
  path: string;
  zipName: string;
};

const fr = (cents: number | null | undefined) => ((cents ?? 0) / 100).toFixed(2);

function sanitize(s: string) {
  return s.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "doc";
}

const SIGNED_URL_TTL = 30 * 24 * 3600; // 30 days

export type ExportModule = "purchase" | "card" | "expense" | "combined";

export async function collectExport(
  period: string,
  module: ExportModule
): Promise<{ rows: ExportRow[]; docs: ExportDoc[] }> {
  const admin = createAdminClient();
  const rows: ExportRow[] = [];
  const docs: ExportDoc[] = [];
  // inclusion, not negation: `module !== "card"` only worked while there were two modules
  const want = (part: "purchase" | "card" | "expense") =>
    module === "combined" || module === part;

  async function link(bucket: "invoices" | "receipts", path: string | null) {
    if (!path) return "";
    const { data } = await admin.storage.from(bucket).createSignedUrl(path, SIGNED_URL_TTL);
    return data?.signedUrl ?? "";
  }

  if (want("purchase")) {
    const { data: purchases } = await admin
      .from("purchases")
      .select(
        "*, expense_type:expense_types(account_code), cost_center:cost_centers(code), creator:profiles!purchases_created_by_fkey(full_name)"
      )
      .eq("accounting_period", period)
      .order("invoice_date");
    for (const p of (purchases as any[]) ?? []) {
      rows.push({
        date: p.invoice_date,
        document_no: p.invoice_number ?? p.id.slice(0, 8),
        vendor_or_description: p.vendor_name,
        account_code: p.expense_type?.account_code ?? "",
        cost_center: p.cost_center?.code ?? "",
        currency: p.currency,
        amount_net: fr(p.amount_net_cents),
        vat_rate: String(p.vat_rate),
        vat_amount: fr(p.amount_vat_cents),
        amount_gross: fr(p.amount_gross_cents),
        person: p.creator?.full_name ?? "",
        paid_at: p.paid_at ? String(p.paid_at).slice(0, 10) : "",
        file_link: await link("invoices", p.invoice_file_path),
      });
      if (p.invoice_file_path) {
        const ext = p.invoice_file_path.split(".").pop() ?? "pdf";
        docs.push({
          bucket: "invoices",
          path: p.invoice_file_path,
          zipName: `${period}_${sanitize(p.vendor_name)}_${fr(p.amount_gross_cents)}.${ext}`,
        });
      }
    }
  }

  if (want("card")) {
    const { data: statements } = await admin
      .from("statements")
      .select("id, card:cards(label)")
      .eq("period", period);
    const stmtIds = ((statements as any[]) ?? []).map((s) => s.id);
    if (stmtIds.length > 0) {
      const { data: lines } = await admin
        .from("statement_lines")
        .select(
          "*, expense_type:expense_types(account_code), cost_center:cost_centers(code), spender:profiles!statement_lines_spender_id_fkey(full_name)"
        )
        .in("statement_id", stmtIds)
        .order("txn_date");
      for (const l of (lines as any[]) ?? []) {
        const gross = l.amount_cents;
        const rate = Number(l.vat_rate ?? 0);
        const net = rate > 0 ? Math.round(gross / (1 + rate / 100)) : gross;
        rows.push({
          date: l.txn_date,
          document_no: l.id.slice(0, 8),
          vendor_or_description: l.description,
          account_code: l.expense_type?.account_code ?? "",
          cost_center: l.cost_center?.code ?? "",
          currency: l.currency,
          amount_net: fr(net),
          vat_rate: String(rate),
          vat_amount: fr(gross - net),
          amount_gross: fr(gross),
          person: l.spender?.full_name ?? "",
          paid_at: "",
          file_link: await link("receipts", l.receipt_file_path),
        });
        if (l.receipt_file_path) {
          const ext = l.receipt_file_path.split(".").pop() ?? "pdf";
          docs.push({
            bucket: "receipts",
            path: l.receipt_file_path,
            zipName: `${period}_${sanitize(l.description)}_${fr(gross)}.${ext}`,
          });
        }
      }
    }
  }

  if (want("expense")) {
    // One row per claim LINE, all sharing document_no = claim_number, so the
    // accountant books Dr each expense account / Cr the employee payable and the
    // rows sum exactly to the single bank transfer.
    const { data: claims } = await admin
      .from("expense_claims")
      .select(
        "id, claim_number, note_date, paid_at, cost_center:cost_centers(code), " +
          "claimant:profiles!expense_claims_claimant_id_fkey(full_name), " +
          "lines:expense_claim_lines(*, expense_type:expense_types(account_code), cost_center:cost_centers(code))"
      )
      .eq("accounting_period", period)
      .order("note_date");

    for (const c of (claims as any[]) ?? []) {
      for (const l of c.lines ?? []) {
        const gross = l.amount_chf_cents;
        const vat = l.amount_vat_cents ?? 0;
        // Books are in CHF: always emit the CHF figure and keep the FX / mileage
        // trail in the description, leaving the 13-column contract untouched.
        const desc =
          l.line_kind === "mileage"
            ? `${l.description} — ${l.distance_km} km @ ${fr(l.mileage_rate_cents_per_km)}/km`
            : String(l.currency).trim() !== "CHF"
            ? `${l.description} — ${String(l.currency).trim()} ${fr(l.amount_cents)} @ ${l.fx_rate}`
            : l.description;
        rows.push({
          date: l.expense_date,
          document_no: c.claim_number,
          vendor_or_description: desc,
          account_code: l.expense_type?.account_code ?? "",
          cost_center: l.cost_center?.code ?? c.cost_center?.code ?? "",
          currency: "CHF",
          amount_net: fr(gross - vat),
          vat_rate: String(l.vat_rate),
          vat_amount: fr(vat),
          amount_gross: fr(gross),
          person: c.claimant?.full_name ?? "",
          paid_at: c.paid_at ? String(c.paid_at).slice(0, 10) : "",
          file_link: await link("receipts", l.receipt_file_path),
        });
        if (l.receipt_file_path) {
          const ext = l.receipt_file_path.split(".").pop() ?? "pdf";
          docs.push({
            bucket: "receipts",
            path: l.receipt_file_path,
            zipName: `${period}_${c.claim_number}_${sanitize(l.description)}_${fr(gross)}.${ext}`,
          });
        }
      }
    }
  }

  rows.sort((a, b) => a.date.localeCompare(b.date));
  return { rows, docs };
}

export function toCsv(rows: ExportRow[]): string {
  const cols: (keyof ExportRow)[] = [
    "date",
    "document_no",
    "vendor_or_description",
    "account_code",
    "cost_center",
    "currency",
    "amount_net",
    "vat_rate",
    "vat_amount",
    "amount_gross",
    "person",
    "paid_at",
    "file_link",
  ];
  const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [
    cols.join(";"),
    ...rows.map((r) => cols.map((c) => esc(r[c] ?? "")).join(";")),
  ].join("\n");
}
