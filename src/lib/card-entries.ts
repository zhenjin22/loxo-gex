// Card journal entries with what the slip for AbaNinja needs. Server-side
// loader shared by the statement page and the month close.

import { abaNinjaSlip, type SlipRow } from "@/lib/card-statement";

export type CardEntryView = {
  id: string;
  entry_no: string | null;
  entry_date: string;
  period: string;
  description: string;
  status: string;
  external_ref: string | null;
  statement_ref: string | null;
  slip: (SlipRow & { name: string })[];
  debit_cents: number;
  credit_cents: number;
};

export async function loadCardEntries(
  supabase: any,
  filter: { importId?: string; period?: string }
): Promise<CardEntryView[]> {
  let q = supabase
    .from("journal_entries")
    .select(
      "id, entry_no, entry_date, period, description, status, external_ref, source_ref, journal_lines(line_no, debit_cents, credit_cents, vat_code, description, account:accounts(number, name))"
    )
    .eq("source", "card")
    .in("status", ["draft", "posted"])
    .order("entry_date");
  if (filter.importId) q = q.eq("source_ref", filter.importId);
  if (filter.period) q = q.eq("period", filter.period);
  const { data } = await q;

  const { data: setting } = await supabase.from("settings").select("value").eq("key", "card_accounts").maybeSingle();
  const input_vat = (setting?.value as any)?.input_vat ?? "1171";

  return ((data as any[]) ?? []).map((e) => {
    const lines = [...(e.journal_lines ?? [])]
      .sort((a: any, b: any) => a.line_no - b.line_no)
      .map((l: any) => ({
        account_number: l.account?.number ?? "?",
        name: l.account?.name ?? "",
        debit_cents: Number(l.debit_cents),
        credit_cents: Number(l.credit_cents),
        vat_code: l.vat_code,
        description: l.description ?? "",
      }));
    const names = new Map(lines.map((l) => [l.account_number, l.name]));
    return {
      id: e.id,
      entry_no: e.entry_no,
      entry_date: e.entry_date,
      period: e.period,
      description: e.description,
      status: e.status,
      external_ref: e.external_ref,
      statement_ref: e.source_ref,
      slip: abaNinjaSlip(lines, { input_vat }).map((r) => ({ ...r, name: names.get(r.account_number) ?? "" })),
      debit_cents: lines.reduce((s, l) => s + l.debit_cents, 0),
      credit_cents: lines.reduce((s, l) => s + l.credit_cents, 0),
    };
  });
}
