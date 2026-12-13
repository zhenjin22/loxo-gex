// The weekly "missing receipts" digest: who still owes which receipt, and
// which uploaded receipts need a decision. Read with the service role (no
// user session: it is fetched by Power Automate), so keep it server-only.

import type { SupabaseClient } from "@supabase/supabase-js";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const chf = (c: number) =>
  (c / 100).toLocaleString("de-CH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dmy = (d: string) => d.split("-").reverse().join(".");

export type Digest = { lines: number; cents: number; receipts: number; html: string; text: string };

export async function buildMissingReceiptsDigest(admin: SupabaseClient, appUrl: string): Promise<Digest> {
  const { data: lines } = await admin
    .from("statement_lines")
    .select(
      "txn_date, description, amount_cents, orig_currency, orig_amount_cents, spender:profiles!statement_lines_spender_id_fkey(full_name), statement:statements!inner(period, card:cards(last4))"
    )
    .eq("status", "unmatched")
    .order("txn_date");
  const { data: receipts } = await admin
    .from("receipt_uploads")
    .select("original_filename, status, extracted, match_reason")
    .in("status", ["unmatched", "review", "failed"])
    .order("uploaded_at");

  const byHolder = new Map<string, any[]>();
  for (const l of (lines as any[]) ?? []) {
    const who = `${l.spender?.full_name ?? "Unassigned"} (card ${l.statement?.card?.last4 ?? "?"})`;
    byHolder.set(who, [...(byHolder.get(who) ?? []), l]);
  }
  const total = ((lines as any[]) ?? []).reduce((t, l) => t + l.amount_cents, 0);
  const n = (lines as any[])?.length ?? 0;
  const r = (receipts as any[]) ?? [];

  let html = `<p>Hello Ramtin,</p>
<p>These card payments still have no receipt (${n} lines, CHF ${chf(total)}). Please collect them from the cardholders and drop them in <a href="${appUrl}/receipts">Receipts</a>: they attach to the right line by themselves. If a receipt really cannot be found, the cardholder marks the line "No receipt" with a short reason in <a href="${appUrl}/reconcile">Card lines</a> (no VAT is then claimed). Charges under CHF 20 need no receipt.</p>`;
  let text = `${n} card lines without receipt, CHF ${chf(total)}.\n`;

  for (const [who, ls] of byHolder) {
    const sum = ls.reduce((t: number, l: any) => t + l.amount_cents, 0);
    html += `<h3>${esc(who)} — ${ls.length} lines, CHF ${chf(sum)}</h3><table border="1" cellpadding="4" cellspacing="0"><tr><th>Date</th><th>Merchant</th><th>Original</th><th>CHF</th></tr>`;
    for (const l of ls) {
      const orig = l.orig_currency ? `${l.orig_currency} ${chf(l.orig_amount_cents ?? 0)}` : "";
      html += `<tr><td>${dmy(l.txn_date)}</td><td>${esc(l.description)}</td><td>${orig}</td><td align="right">${chf(l.amount_cents)}</td></tr>`;
      text += `${who}\t${l.txn_date}\t${l.description}\t${chf(l.amount_cents)}\n`;
    }
    html += `</table>`;
  }

  if (r.length) {
    html += `<h3>Uploaded receipts that need a decision (${r.length})</h3><p>Not matched to any card line: confirm the suggestion, link by hand, or dismiss (e.g. paid privately or by invoice) in <a href="${appUrl}/receipts">Receipts</a>.</p><ul>`;
    for (const x of r) {
      const e = x.extracted ?? {};
      html += `<li>${esc(x.original_filename || "receipt")} — ${esc(e.merchant ?? "?")}, ${e.date ? dmy(e.date) : "?"}, ${e.currency ?? ""} ${e.total_cents != null ? chf(e.total_cents) : "?"} (${esc(x.match_reason ?? x.status)})</li>`;
    }
    html += `</ul>`;
  }
  html += `<p>This list is sent every Monday by the LOXO finance system.</p>`;
  return { lines: n, cents: total, receipts: r.length, html, text };
}

/** Monday 06:00 UTC of the week containing d, and its ISO week label. */
export function weekOf(d = new Date()) {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day, 6));
  const thursday = new Date(monday.getTime() + 3 * 86_400_000);
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((thursday.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return { monday, label: `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}` };
}
