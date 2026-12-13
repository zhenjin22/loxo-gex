import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { CloseClient } from "./close-client";
import { loadCardEntries } from "@/lib/card-entries";
import { lastDayOfMonth } from "@/lib/card-statement";

// server actions on this page can read receipts again (VAT tables): allow the time
export const maxDuration = 300;

export default async function ClosePage({
  searchParams,
}: {
  searchParams: { period?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const period = searchParams.period ?? new Date().toISOString().slice(0, 7);
  const monthStart = `${period}-01`;
  const nextMonth = (() => {
    const [y, m] = period.split("-").map(Number);
    return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
  })();

  // Card charges belong to the month they were made in (cutoff). Charges from
  // before the start of this system are booked in its first month.
  const { data: cut } = await supabase.from("settings").select("value").eq("key", "card_cutoff").maybeSingle();
  const cutoffStart: string = (cut?.value as any)?.start ?? "2026-10-01";
  const monthEnd = lastDayOfMonth(period);
  const fromDate = period === cutoffStart.slice(0, 7) ? "1900-01-01" : monthStart;

  const [
    { data: lines },
    { data: purchases },
    { data: claims },
    { data: strayReceipts },
    { data: closeRow },
    { data: nextStatement },
    entries,
  ] = await Promise.all([
    monthEnd < cutoffStart
      ? Promise.resolve({ data: [] as any[] })
      : supabase
          .from("statement_lines")
          .select(
            "id, status, amount_cents, description, txn_date, locked, spender:profiles!statement_lines_spender_id_fkey(id, full_name)"
          )
          .gte("txn_date", fromDate)
          .lte("txn_date", monthEnd)
          .order("txn_date"),
    supabase
      .from("purchases")
      .select("id, vendor_name, amount_gross_cents, currency, status, locked, invoice_date")
      .gte("invoice_date", monthStart)
      .lt("invoice_date", nextMonth),
    supabase
      .from("expense_claims")
      .select(
        "id, claim_number, title, status, locked, note_date, claimant:profiles!expense_claims_claimant_id_fkey(full_name), lines:expense_claim_lines(amount_chf_cents)"
      )
      .gte("note_date", monthStart)
      .lt("note_date", nextMonth)
      .neq("status", "draft"),
    // the mirror image of unmatched lines: receipts that never found one
    supabase
      .from("receipt_uploads")
      .select("id, original_filename, extracted, status, uploaded_at")
      .in("status", ["review", "unmatched", "failed"])
      .limit(200),
    supabase.from("month_closes").select("*, closer:profiles(full_name)").eq("period", period).maybeSingle(),
    supabase
      .from("card_statement_imports")
      .select("statement_date")
      .eq("status", "imported")
      .gt("statement_date", monthEnd)
      .order("statement_date")
      .limit(1)
      .maybeSingle(),
    loadCardEntries(supabase, { period }),
  ]);

  return (
    <CloseClient
      period={period}
      lines={(lines as any[]) ?? []}
      cardApplies={monthEnd >= cutoffStart}
      coveredBy={nextStatement?.statement_date ?? null}
      entries={entries}
      closeRow={closeRow as any}
      purchases={(purchases as any[]) ?? []}
      claims={(claims as any[]) ?? []}
      strayReceipts={(strayReceipts as any[]) ?? []}
    />
  );
}
